// The JSON file a run writes, and reading one back.
import { readFileSync, writeFileSync } from "node:fs";

/** One contender's figures for one operation. */
export interface Result {
  contender: string;
  operation: string;
  /** Raw `pg`'s operation it's compared with: the same one, except for `create`. */
  comparedWith: string;
  /** Whether it does more than that operation, as `create` does: validations and callbacks. */
  doesMoreWork: boolean;
  /** How many queries it sends. */
  queries: number;
  p50Ms: number;
}

export interface Run {
  /** The file's format: raised when a field changes its meaning or goes. */
  format: 1;
  results: Result[];
}

export function writeRun(file: string, run: Run): void {
  writeFileSync(file, `${JSON.stringify(run, null, 2)}\n`);
}

/** The run `file` holds, or an error when it isn't one this code reads. */
export function readRun(file: string): Run {
  const run = JSON.parse(readFileSync(file, "utf8")) as Run;
  if (run.format !== 1 || !Array.isArray(run.results)) {
    throw new Error(`${file} isn't a benchmark run in format 1`);
  }
  return run;
}
