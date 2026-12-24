// What a D1 contender is: one ORM at one version, a Worker in a folder of contenders/d1/ whose contender.ts serves what `open` gives (serve.ts).
import type { D1Database } from "@cloudflare/workers-types";
import type { Operation } from "../contender.ts";
import type { Inputs, OperationName } from "../operations.ts";

/** One operation as a contender performs it on D1. */
export interface D1Operation<Input> extends Operation<Input> {
  /** How many times it goes to D1, written down here and checked: a `batch()` is one, however many queries it holds. */
  roundTrips: number;
}

export interface D1Contender {
  operations: { [Name in Exclude<OperationName, "create">]: D1Operation<Inputs[Name]> } & {
    /** Only for an ORM whose Models validate and run callbacks. */
    create?: D1Operation<Inputs["create"]>;
  };
}

/** Opens an ORM on the Worker's `DB` binding, for one that's given it. Arbor finds it by its name. */
export type OpenD1Contender = (db: D1Database) => D1Contender;
