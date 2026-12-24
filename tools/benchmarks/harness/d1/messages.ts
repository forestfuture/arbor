// What the harness and a D1 contender's Worker say to each other, as JSON.
import type { Inputs, OperationName } from "../operations.ts";

/** An operation to perform once, untimed. */
export interface CheckRequest {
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
}

const dateInputs = new Set(["before", "createdAt"]);

/** Makes the inputs that are Dates (operations.ts) Dates again, from their JSON. */
export const reviveDates = (key: string, value: unknown): unknown =>
  dateInputs.has(key) ? new Date(value as string) : value;
