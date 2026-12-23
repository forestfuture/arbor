// The JSON file a benchmark run writes (#941), and how results compare, with no database.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { asPlain } from "../../tools/benchmarks/harness/plain.ts";
import { readRun, writeRun, type Run } from "../../tools/benchmarks/harness/run-file.ts";
import { scratchDirs } from "../support/scratch.ts";
import { smallData, smallSampling } from "./small-run.ts";

const scratch = scratchDirs();

const run: Run = {
  format: 1,
  date: "2026-12-23T17:00:00.000Z",
  commit: "9fb95279b0000000000000000000000000000000",
  hasChanges: false,
  versions: { pg: { pg: "8.23.1" } },
  node: "v24.16.0",
  machine: { cpu: "A CPU", cores: 8, memoryGb: 32, system: "linux 6.1 x64" },
  postgres: { version: "17.11", settings: { fsync: "on" } },
  data: smallData,
  sampling: smallSampling,
  turnSeed: 7,
  results: [
    {
      contender: "pg",
      operation: "insert",
      comparedWith: "insert",
      doesMoreWork: false,
      samples: 10,
      queries: 1,
      p50Ms: 0.1,
      p95Ms: 0.2,
      cpuMs: 0.05,
      relative: { queries: 1, p50: 1, p95: 1, cpu: 1 },
    },
  ],
};

describe("a run's file", () => {
  test("is JSON that holds the whole run", () => {
    const file = join(scratch("benchmarks-"), "run.json");
    writeRun(file, run);

    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(run);
    expect(readRun(file)).toEqual(run);
  });

  test.for([
    ["another format", { ...run, format: 2 }],
    ["no results", { format: 1 }],
  ] as const)("is refused when it has %s", ([, content]) => {
    const file = join(scratch("benchmarks-"), "run.json");
    writeFileSync(file, JSON.stringify(content));

    expect(() => readRun(file)).toThrow("isn't a benchmark run in format 1");
  });
});

describe("asPlain()", () => {
  const time = "2026-01-01T00:00:00.000Z";

  test("tells a Date from its text, which an ORM returns when it skips parsing it", () => {
    expect(asPlain([{ id: 1, createdAt: new Date(time) }])).not.toEqual(
      asPlain([{ id: 1, createdAt: time }]),
    );
  });

  test("sorts an association's records by id, and keeps the result's own order", () => {
    const comments = [{ id: 9 }, { id: 4 }];

    expect(asPlain([{ id: 2, comments }, { id: 1 }])).toEqual([
      { id: 2, comments: [{ id: 4 }, { id: 9 }] },
      { id: 1 },
    ]);
  });
});
