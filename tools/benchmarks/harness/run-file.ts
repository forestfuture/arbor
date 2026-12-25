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

/** One contender's times for one operation on D1, whose Workers can't read their own CPU time. */
export interface D1Result extends Omit<Result, "cpuMs" | "relative"> {
  roundTrips: number;
  /** Requests that failed, which `samples` leaves out. */
  failed: number;
  relative: Omit<Relative, "cpu">;
}

/** A run on deployed Workers and a real D1 database. */
export interface D1Run extends Pick<
  Run,
  "format" | "date" | "commit" | "hasChanges" | "versions" | "data" | "turnSeed"
> {
  database: "d1";
  /** Where the database answered from: its data center, in D1's region, such as "SJC in WNAM". */
  regions: string[];
  /** Where the Workers ran: Cloudflare's `cf-placement` header, each value it had. */
  placements: string[];
  /** A tiny query's round trip, at p50: every timing ended with one, which has been taken off it. */
  roundTripMs: number;
  results: D1Result[];
  /** The operations a contender has no times for: it went over the plan's CPU time, or its memory. */
  overLimit: { contender: string; operation: OperationName }[];
}

export function writeRun(file: string, run: Run | D1Run): void {
  writeFileSync(file, `${JSON.stringify(run, null, 2)}\n`);
}

/** The run `file` holds, or an error when it isn't one this code reads. */
export function readRun(file: string): Run | D1Run {
  const run = JSON.parse(readFileSync(file, "utf8")) as Partial<Run | D1Run>;
  if (run.format !== 1 || !Array.isArray(run.results)) {
    throw new Error(`${file} isn't a benchmark run in format 1`);
  }
  return run as Run | D1Run;
}
