// The ORM benchmarks' harness on a real Postgres (#941): a small run of every contender, the results file it writes, and the differences that stop it. Needs `vp run bench:install` first.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, test } from "vite-plus/test";
import { compare } from "../../tools/benchmarks/harness/compare.ts";
import { contenders } from "../../tools/benchmarks/harness/contenders.ts";
import { operationNames } from "../../tools/benchmarks/harness/operations.ts";
import { readRun, type Run } from "../../tools/benchmarks/harness/run-file.ts";
import { scratchDirs } from "../support/scratch.ts";
import { benchmarkServer, smallData } from "./server.ts";

const scratch = scratchDirs();
const newFile = () => join(scratch("benchmarks-", true), "run.json");

/** A contender in fixtures/ that does something its written-down answer doesn't. */
const fixture = (name: string) => ({
  name,
  module: new URL(`./fixtures/${name}.ts`, import.meta.url),
});

// Each contender's results and query counts are checked as the run starts, so a run that ends says
// that they match raw pg's and those written down.
describe("a benchmark run", () => {
  let run: Run;

  beforeAll(async () => {
    const file = newFile();
    await compare({ server: benchmarkServer, data: smallData, file });
    run = readRun(file);
  });

  test("compares raw pg with each ORM", () => {
    expect(contenders.map(({ name }) => name)).toEqual(["pg", "arbor", "drizzle", "prisma-7"]);
  });

  test("times each operation of the comparison", () => {
    expect(operationNames).toEqual([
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
    expect(run.results.every(({ p50Ms }) => p50Ms > 0)).toBe(true);
  });
});

describe("a contender that isn't doing the same work", () => {
  const runWith = async (name: string, file: string) =>
    compare({
      server: benchmarkServer,
      data: smallData,
      file,
      contenders: [contenders[0]!, fixture(name)],
    });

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
