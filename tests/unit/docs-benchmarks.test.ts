// The guide's Benchmarks page shows figures worked out from the runs in tools/benchmarks/published.
// These tests work out its tables, its versions and its main claims again.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { operationNames, type OperationName } from "../../tools/benchmarks/harness/operations.ts";
import { readRun, type Run } from "../../tools/benchmarks/harness/run-file.ts";
import { median } from "../support/duration-sequencer.ts";
import { guidePages } from "../support/guide-pages.ts";

const benchmarks = join(import.meta.dirname, "../../tools/benchmarks");
const page = guidePages().find(({ name }) => name === "(background)/benchmarks.md")!.text;

function runsOf(day: string): Run[] {
  const folder = join(benchmarks, "published", day);
  return readdirSync(folder).map((file) => readRun(join(folder, file)) as Run);
}

const runs = runsOf("2026-12-27");
const fasterServer = runsOf("2026-12-24");
const orms = ["arbor", "drizzle", "prisma-7"];

const resultOf = (run: Run, contender: string, operation: OperationName) =>
  run.results.find((each) => each.contender === contender && each.operation === operation);

/** What the ORM added to the driver in each run, or nothing when it lacks the operation. */
const added = (each: Run[], orm: string, operation: OperationName): number[] =>
  each.flatMap((run) => {
    const result = resultOf(run, orm, operation);
    return result ? [result.p50Ms - resultOf(run, "pg", result.comparedWith)!.p50Ms] : [];
  });

/** The driver's times for the operation, or for the one it's compared with. */
const driver = (each: Run[], operation: OperationName): number[] =>
  each.map((run) => {
    const { comparedWith } = resultOf(run, "arbor", operation)!;
    return resultOf(run, "pg", comparedWith)!.p50Ms;
  });

const medianOf = (values: number[]) => (values.length === 0 ? "—" : median(values).toFixed(2));

/** The cells after the first of each row in the table under a heading. */
function tableUnder(heading: string): string[][] {
  const section = page.split(`\n## ${heading}\n`)[1]!.split("\n## ")[0]!;
  return section
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .slice(2)
    .map((line) =>
      line
        .split("|")
        .slice(2, -1)
        .map((cell) => cell.trim()),
    );
}

/** The ORMs of one run, from the fastest at the operation. */
const order = (run: Run, operation: OperationName) =>
  orms.toSorted((a, b) => resultOf(run, a, operation)!.p50Ms - resultOf(run, b, operation)!.p50Ms);

describe("the Benchmarks page", () => {
  test.each([
    { heading: "Time added to each query", each: runs, count: 25 },
    { heading: "The same on a faster server", each: fasterServer, count: 5 },
  ])("shows what each ORM added, under “$heading”", ({ heading, each, count }) => {
    expect(each).toHaveLength(count);
    expect(tableUnder(heading)).toEqual(
      operationNames.map((operation) => [
        `${medianOf(driver(each, operation))} ms`,
        ...orms.map((orm) => medianOf(added(each, orm, operation))),
      ]),
    );
  });

  test("shows the round trips each ORM's code says it makes on D1", () => {
    const trips = orms.map((orm) => {
      const code = readFileSync(join(benchmarks, "contenders/d1", orm, "contender.ts"), "utf8");
      return [...code.matchAll(/roundTrips: (\d+)/g)].map(([, count]) => count);
    });
    const shared = operationNames.filter((operation) => operation !== "create");

    expect(tableUnder("Round trips on D1")).toEqual(
      shared.map((_, row) => trips.map((counts) => counts[row])),
    );
  });

  test("says that Arbor adds less than 0.2 ms to a small read, and less than Prisma", () => {
    expect(page).toContain("Arbor adds less than 0.2 ms to finding a record or loading a page");
    for (const operation of ["find-by-key", "filtered-page"] as const) {
      expect(Math.max(...added(runs, "arbor", operation))).toBeLessThan(0.2);
      for (const run of [...runs, ...fasterServer]) {
        expect(order(run, operation)[2]).toBe("prisma-7");
      }
    }
  });

  test("says how much longer 1,000 records and a new one take", () => {
    expect(page).toContain("Loading 1,000 took about 1.2 ms longer");
    expect(median(added(runs, "arbor", "load-1000")).toFixed(1)).toBe("1.2");
    expect(page).toContain("saving a new record about 0.4 ms longer");
    expect(median(added(runs, "arbor", "create")).toFixed(1)).toBe("0.4");
  });

  test("says where another ORM was faster than Arbor in every run", () => {
    expect(page).toContain("Drizzle added less than Arbor to loading 1,000 records in all 30 runs");
    expect(page).toContain("Prisma was faster than Arbor in all 30 runs");
    expect(page).toContain("Arbor added the most of the three in all 30 runs");
    for (const run of [...runs, ...fasterServer]) {
      const bulk = order(run, "load-1000");
      expect(bulk.indexOf("drizzle")).toBeLessThan(bulk.indexOf("arbor"));
      const nested = order(run, "load-two-levels");
      expect(nested.indexOf("prisma-7")).toBeLessThan(nested.indexOf("arbor"));
      expect(order(run, "insert")[2]).toBe("arbor");
    }
  });

  test("says how the ORMs did at associations on the faster server", () => {
    expect(page).toContain("Drizzle was the fastest at loading associations in all five runs");
    for (const run of fasterServer) {
      expect(order(run, "load-two-levels")).toEqual(["drizzle", "prisma-7", "arbor"]);
    }
  });

  test("gives the range of what Drizzle added to loading associations", () => {
    const extra = added(runs, "drizzle", "load-two-levels");

    expect(page).toContain(
      `from ${Math.min(...extra).toFixed(2)} to ${Math.max(...extra).toFixed(2)} ms`,
    );
  });

  test("names the versions measured", () => {
    for (const { versions, node, postgres } of runs) {
      const measured = [
        `Arbor ${versions["arbor"]!["@forestfuture/arbor"]}`,
        `Drizzle ${versions["drizzle"]!["drizzle-orm"]}`,
        `Prisma ${versions["prisma-7"]!["@prisma/client"]}`,
        `\`pg\` ${versions["pg"]!["pg"]}`,
        `Node.js ${node.slice(1)}`,
        `Postgres ${postgres.version.split(" ")[0]}`,
      ];
      expect(measured.filter((each) => !page.includes(each))).toEqual([]);
    }
  });
});
