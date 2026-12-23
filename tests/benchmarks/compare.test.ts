// The ORM benchmarks' harness on a real Postgres (#941): a small run of every contender, and the results file it writes. Needs `vp run build` and `vp run bench:install` first.
import { join } from "node:path";
import { beforeAll, describe, expect, test } from "vite-plus/test";
import { compare } from "../../tools/benchmarks/harness/compare.ts";
import { readRun, type Run } from "../../tools/benchmarks/harness/run-file.ts";
import { scratchDirs } from "../support/scratch.ts";
import { benchmarkServer, smallData } from "./server.ts";

const scratch = scratchDirs();

describe("a benchmark run", () => {
  let run: Run;

  beforeAll(async () => {
    const file = join(scratch("benchmarks-", true), "run.json");
    await compare({ server: benchmarkServer, data: smallData, file });
    run = readRun(file);
  });

  test("writes raw pg's time to find a record by its key", () => {
    const result = run.results.find(
      ({ contender, operation }) => contender === "pg" && operation === "find-by-key",
    );

    expect(result?.queries).toBe(1);
    expect(result?.p50Ms).toBeGreaterThan(0);
  });
});
