// What a contender is: one ORM at one version, in a folder of contenders/ whose contender.ts exports `open`.
import type { Inputs, OperationName } from "./operations.ts";

/** One operation as a contender performs it. */
export interface Operation<Input> {
  /** How many queries it sends, written down here and checked before anything is timed. */
  queries: number;
  /** What's timed: the ORM's own call, awaited, and nothing else. */
  run(input: Input): Promise<unknown>;
  /** The result as plain objects like raw `pg`'s, when it isn't, to compare the two. Never timed. */
  plain?(result: unknown): unknown;
}

/** An ORM connected to the benchmark's database. */
interface Contender {
  operations: { [Name in Exclude<OperationName, "create">]: Operation<Inputs[Name]> } & {
    /** Only for an ORM whose Models validate and run callbacks. */
    create?: Operation<Inputs["create"]>;
  };
  close(): Promise<void>;
}

/**
 * Connects to the database at `url`, which `DATABASE_URL` names too, for an ORM that reads it. Each
 * contender keeps the pool its documentation gives it: 10 clients, `pg`'s default, in every one.
 */
export type OpenContender = (url: string) => Contender;
