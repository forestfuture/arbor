// Whose turn it is: the contenders interleave, so a machine that slows down slows them all.
import type { OperationName } from "./operations.ts";
import { shuffled, type Random } from "./random.ts";

/** One batch of an operation's samples for one contender to run. */
interface Turn<Contender> {
  round: number;
  operation: OperationName;
  contender: Contender;
}

interface TurnsOptions {
  rounds: number;
  operations: readonly OperationName[];
  random: Random;
}

/** Every turn of a run: in each round, each contender has one at each operation, in a new order. */
export function* turns<Contender>(
  { rounds, operations, random }: TurnsOptions,
  contenders: readonly Contender[],
): Generator<Turn<Contender>> {
  for (let round = 0; round < rounds; round++) {
    for (const operation of operations) {
      for (const contender of shuffled(contenders, random)) yield { round, operation, contender };
    }
  }
}
