// What the harness and a D1 contender's Worker say to each other, as JSON.
import type { Inputs, OperationName } from "../operations.ts";

/** An operation to perform once, untimed. */
export interface CheckRequest {
  ask: "check";
  operation: OperationName;
  input: Inputs[OperationName];
}

export interface CheckAnswer {
  /** As plain objects (plain.ts). */
  result: unknown;
  queries: number;
  roundTrips: number;
  /** How many of each the contender's file says it sends. */
  expectedQueries: number;
  expectedRoundTrips: number;
  /** How many rows D1 read for it, which a day's limit counts. */
  rowsRead: number;
}

/** An operation to time once. */
export interface TimeRequest {
  ask: "time";
  operation: OperationName;
  input: Inputs[OperationName];
  /** For one that writes: the last seeded author's key. Those after it are deleted once it's timed. */
  lastSeededId?: number;
}

export interface TimeAnswer {
  /** From opening the ORM until a tiny query sent after the operation is answered. */
  ms: number;
  /** How long another tiny query took, with nothing beside it: a round trip, to take off `ms`. */
  tripMs: number;
  /** Whether nothing ran before it in this copy of the Worker, so it also paid for starting up. */
  isFirst: boolean;
  /** Where the database that answered is: its data center, in D1's region, such as "SJC in WNAM". */
  region: string | undefined;
}

const dateInputs = new Set(["before", "createdAt"]);

/** Makes the inputs that are Dates (operations.ts) Dates again, from their JSON. */
export const reviveDates = (key: string, value: unknown): unknown =>
  dateInputs.has(key) ? new Date(value as string) : value;
