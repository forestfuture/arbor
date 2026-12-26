// The ORM benchmarks' harness on a real Postgres (#941): a small run of every contender, the results file it writes, and the differences that stop it. Needs `vp run bench:install` first.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, test } from "vite-plus/test";
import { compare } from "../../tools/benchmarks/harness/compare.ts";
import { contenders } from "../../tools/benchmarks/harness/contenders.ts";
import { withClient } from "../../tools/benchmarks/harness/database.ts";
import { operationNames } from "../../tools/benchmarks/harness/operations.ts";
import { readRun, type Run } from "../../tools/benchmarks/harness/run-file.ts";
import { benchmarkServer } from "../../tools/benchmarks/harness/server.ts";
import { scratchDirs } from "../support/scratch.ts";
import { smallData, smallSampling } from "./small-run.ts";

const scratch = scratchDirs();
const newFile = () => join(scratch("benchmarks-", true), "run.json");

/** A contender in fixtures/ that does something its written-down answer doesn't. */
const fixture = (name: string) => ({
  name,
  module: new URL(`./fixtures/${name}.ts`, import.meta.url),
  packages: [],
});

/** The version a contender's package.json pins, so a bump needs no change here. */
function pinned(contender: string, dependency: string): string | undefined {
  const file = new URL(
    `../../tools/benchmarks/contenders/${contender}/package.json`,
    import.meta.url,
  );
  const manifest = JSON.parse(readFileSync(file, "utf8")) as {
    dependencies: Record<string, string>;
  };
  return manifest.dependencies[dependency];
}

// Each contender's results and query counts are checked as the run starts, so a run that ends says
// that they match raw pg's and those written down.
describe("a benchmark run", () => {
  let run: Run;

  beforeAll(async () => {
    const file = newFile();
    await compare({ server: benchmarkServer, data: smallData, sampling: smallSampling, file });
    run = readRun(file) as Run;
  });

  test("compares raw pg with each ORM", () => {
    const compared = new Set(run.results.map(({ contender }) => contender));

    expect([...compared]).toEqual(["pg", "arbor", "drizzle", "prisma-7"]);
  });

  test("times each operation of the comparison", () => {
    const timed = new Set(run.results.map(({ operation }) => operation));

    expect([...timed]).toEqual([
      "find-by-key",
      "filtered-page",
      "load-1000",
      "load-two-levels",
      "insert",
      "create",
    ]);
  });

  test("says that create does more work than the insert it's compared with", () => {
    const create = run.results.find(({ operation }) => operation === "create");

    expect(create).toMatchObject({ comparedWith: "insert", doesMoreWork: true });
  });

  test("writes every contender's figures for every operation, and create's for Arbor alone", () => {
    const written = run.results.map(({ contender, operation }) => `${contender} ${operation}`);
    const shared = operationNames.filter((operation) => operation !== "create");

    expect(written.toSorted()).toEqual(
      contenders
        .flatMap(({ name }) => shared.map((operation) => `${name} ${operation}`))
        .concat("arbor create")
        .toSorted(),
    );
  });

  test("times as many samples of an operation as it's asked for, over every round", () => {
    const counts = new Map(run.results.map(({ operation, samples }) => [operation, samples]));

    expect(counts.get("find-by-key")).toBe(10);
    expect(counts.get("load-1000")).toBe(4);
  });

  test("gives raw pg's own figures as 1 relative to raw pg's", () => {
    const own = run.results.filter(({ contender }) => contender === "pg");

    expect(own.map(({ relative }) => relative)).toEqual(
      own.map(() => ({ queries: 1, p50: 1, p95: 1, cpu: 1 })),
    );
  });

  test("compares Prisma 7's three queries with raw pg's own three", () => {
    const load = run.results.find(
      ({ contender, operation }) => contender === "prisma-7" && operation === "load-two-levels",
    );

    expect(load?.queries).toBe(3);
    expect(load?.relative.queries).toBe(1);
  });

  test("names each contender's version", () => {
    const version = expect.stringMatching(/^\d+\.\d+\.\d+/);

    expect(run.versions).toEqual({
      pg: { pg: version },
      arbor: { "@forestfuture/arbor": version, pg: version },
      drizzle: { "drizzle-orm": pinned("drizzle", "drizzle-orm"), pg: version },
      "prisma-7": {
        "@prisma/client": pinned("prisma-7", "@prisma/client"),
        "@prisma/adapter-pg": pinned("prisma-7", "@prisma/adapter-pg"),
      },
    });
  });

  test("records the seed its turns were shuffled with, new for each run", () => {
    expect(run.turnSeed).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(run.turnSeed)).toBe(true);
  });

  test("says what it ran on, from which commit, and when", () => {
    expect(run.machine.cpu).not.toBe("");
    expect(run.machine.cores).toBeGreaterThan(0);
    expect(run.postgres.version).toMatch(/^\d+/);
    expect(run.postgres.settings).toHaveProperty("fsync");
    expect(run.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(new Date(run.date).toISOString()).toBe(run.date);
  });
});

const runWith = async (name: string, file: string, signal?: AbortSignal) =>
  compare({
    server: benchmarkServer,
    data: smallData,
    sampling: smallSampling,
    file,
    contenders: [contenders[0]!, fixture(name)],
    ...(signal && { signal }),
  });

test("runs each contender as in production, where Prisma skips work on every call", async () => {
  await expect(runWith("environment", newFile())).rejects.toThrow("NODE_ENV is production");
});

describe("a run that's cut short", () => {
  /** The runs' databases on the server: a run drops its own, however it ends. */
  const databases = () =>
    withClient(benchmarkServer, async (client) => {
      const { rows } = await client.query({
        text: "SELECT datname FROM pg_database WHERE datname LIKE 'arbor_bench_%' ORDER BY datname",
      });
      return rows;
    });

  test("says a contender's process was killed, and leaves no database", async () => {
    const before = await databases();

    await expect(runWith("killed", newFile())).rejects.toThrow(
      "The killed contender's process ended early, with SIGKILL",
    );
    expect(await databases()).toEqual(before);
  });

  test("stops when its signal aborts, and leaves no database", async () => {
    const before = await databases();
    const signal = AbortSignal.abort(new Error("Stopped"));

    await expect(runWith("extra-query", newFile(), signal)).rejects.toThrow("Stopped");
    expect(await databases()).toEqual(before);
  });
});

describe("a contender that isn't doing the same work", () => {
  test("stops the run when its result differs from raw pg's", async () => {
    const file = newFile();

    await expect(runWith("wrong-result", file)).rejects.toThrow(
      /wrong-result's find-by-key differs from pg's/,
    );
    expect(existsSync(file)).toBe(false);
  });

  test("stops the run when its insert leaves other rows than raw pg's", async () => {
    const file = newFile();

    await expect(runWith("wrong-rows", file)).rejects.toThrow(
      /wrong-rows's insert left other rows than pg's/,
    );
    expect(existsSync(file)).toBe(false);
  });

  test("stops the run when it sends another number of queries than its file says", async () => {
    const file = newFile();

    await expect(runWith("extra-query", file)).rejects.toThrow(
      /extra-query's find-by-key sent 2 queries, not the 1 its contender\.ts says/,
    );
    expect(existsSync(file)).toBe(false);
  });
});
