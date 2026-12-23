// What a contender is: one ORM at one version, in a folder of contenders/ that exports `open`.
import type { Inputs, OperationName } from "./operations.ts";

/** One operation as a contender performs it. */
export interface Operation<Input> {
  /** What's timed: the ORM's own call, awaited, and nothing else. */
  run(input: Input): Promise<unknown>;
  /** The result as plain objects with camelCase names, to compare with raw `pg`'s. Never timed. */
  plain?(result: never): unknown;
}

/** An ORM connected to the benchmark's database. */
interface Contender {
  operations: { [Name in OperationName]: Operation<Inputs[Name]> };
  close(): Promise<void>;
}

/** Each contender's `open`: connects to the database at `url`, with a pool of `poolSize` clients. */
export type OpenContender = (url: string, poolSize: number) => Contender;
