// The guide's Benchmarks page shows figures worked out from the runs in tools/benchmarks/published.
// This works them out again, so neither changes without the other.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { readRun, type Run } from "../../tools/benchmarks/harness/run-file.ts";
import type { OperationName } from "../../tools/benchmarks/harness/operations.ts";

const root = join(import.meta.dirname, "../..");
const page = readFileSync(join(root, "site/docs/(background)/benchmarks.md"), "utf8");

function runsOf(day: string): Run[] {
  const folder = join(root, "tools/benchmarks/published", day);
  return readdirSync(folder).map((file) => readRun(join(folder, file)) as Run);
}

/** The runs the page's table shows. */
const runs = runsOf("2026-12-27");
/** The runs on a faster server, which the page compares them with. */
const fasterServer = runsOf("2026-12-24");

/** The table's rows, in order. */
const operations: OperationName[] = [
  "find-by-key",
  "filtered-page",
  "load-1000",
  "load-two-levels",
  "insert",
  "create",
];

function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

const resultOf = (run: Run, contender: string, operation: OperationName) =>
  run.results.find((each) => each.contender === contender && each.operation === operation);

/** What the driver took for the operation, or for the one `create` is compared with. */
const driverMs = (run: Run, operation: OperationName) =>
  resultOf(run, "pg", operation === "create" ? "insert" : operation)!.p50Ms;

/** The median of what the ORM added to the driver in each run, or a dash without the operation. */
function added(contender: string, operation: OperationName): string {
  if (resultOf(runs[0]!, contender, operation) === undefined) return "—";
  const extra = runs.map(
    (run) => resultOf(run, contender, operation)!.p50Ms - driverMs(run, operation),
  );
  return median(extra).toFixed(2);
}

test("shows the time each ORM added in the published runs", () => {
  const section = page.split("## Time added to each query")[1]!.split("\n## ")[0]!;
  const rows = section
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .slice(2)
    .map((line) =>
      line
        .split("|")
        .slice(2, -1)
        .map((cell) => cell.trim()),
    );

  expect(runs).toHaveLength(25);
  expect(rows).toEqual(
    operations.map((operation) => [
      `${median(runs.map((run) => driverMs(run, operation))).toFixed(2)} ms`,
      added("arbor", operation),
      added("drizzle", operation),
      added("prisma-7", operation),
    ]),
  );
});

const orms = ["arbor", "drizzle", "prisma-7"];

/** The ORM with the lowest p50 in each run. */
const fastestIn = (each: Run[], operation: OperationName) =>
  each.map((run) => {
    const p50Ms = (orm: string) => resultOf(run, orm, operation)!.p50Ms;
    return orms.toSorted((a, b) => p50Ms(a) - p50Ms(b))[0];
  });

test("says which ORM won in every run only where one did", () => {
  expect(new Set(fastestIn(runs, "load-two-levels"))).toEqual(new Set(["prisma-7"]));
  expect(fasterServer).toHaveLength(5);
  expect(new Set(fastestIn(fasterServer, "load-two-levels"))).toEqual(new Set(["drizzle"]));

  for (const operation of ["load-1000", "insert"] as const) {
    const lost = runs.filter(
      (run) =>
        resultOf(run, "drizzle", operation)!.p50Ms >= resultOf(run, "arbor", operation)!.p50Ms,
    );
    expect(lost).toEqual([]);
  }
});

test("says what the faster server added to finding a record", () => {
  const extra = fasterServer.map(
    (run) => resultOf(run, "arbor", "find-by-key")!.p50Ms - driverMs(run, "find-by-key"),
  );

  expect(median(extra).toFixed(2)).toBe("0.03");
});

test("names the versions the published runs measured", () => {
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
