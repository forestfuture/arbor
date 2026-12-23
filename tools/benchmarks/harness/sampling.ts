// How many samples a run takes of each operation.
import type { OperationName } from "./operations.ts";

export interface Sampling {
  /** Whole rounds before the timed ones, whose times are dropped: the code and its caches warm up. */
  warmUpRounds: number;
  rounds: number;
  /** Calls at the start of each batch that aren't timed, since another process ran just before. */
  untimed: number;
  /** The timed calls in each batch: fewer of an operation that takes longer. */
  samples: Record<OperationName, number>;
}
