// The JSON file a run writes, and reading one back.
import { readFileSync, writeFileSync } from "node:fs";
import type { DataSize } from "./data-size.ts";
import type { Machine, Postgres } from "./environment.ts";
import type { OperationName } from "./operations.ts";
import type { Sampling } from "./sampling.ts";
import type { Relative, Times } from "./statistics.ts";

/** One contender's figures for one operation. */
export interface Result extends Times {
  contender: string;
  operation: OperationName;
  /** Raw `pg`'s operation it's compared with: the same one, except for `create`. */
  comparedWith: OperationName;
  /** Whether it does more than that operation, as `create` does: validations and callbacks. */
  doesMoreWork: boolean;
  samples: number;
  /** How many queries it sends. */
  queries: number;
  /** Its figures divided by raw `pg`'s, which are 1. */
  relative: Relative;
}

export interface Run {
  /** The file's format: raised when a field changes its meaning or goes. */
  format: 1;
  /** When the run started, in ISO 8601. */
  date: string;
  commit: string;
  /** Whether tracked files had changes the commit doesn't. */
  hasChanges: boolean;
  /** Each contender's packages, with the version its own install has. */
  versions: Record<string, Record<string, string>>;
  node: string;
  machine: Machine;
  postgres: Postgres;
  data: DataSize;
  sampling: Sampling;
  /** Where the random order of the contenders' turns started: new for each run. */
  turnSeed: number;
  results: Result[];
}

export function writeRun(file: string, run: Run): void {
  writeFileSync(file, `${JSON.stringify(run, null, 2)}\n`);
}

/** The run `file` holds, or an error when it isn't one this code reads. */
export function readRun(file: string): Run {
  const run = JSON.parse(readFileSync(file, "utf8")) as Partial<Run>;
  if (run.format !== 1 || !Array.isArray(run.results)) {
    throw new Error(`${file} isn't a benchmark run in format 1`);
  }
  return run as Run;
}
