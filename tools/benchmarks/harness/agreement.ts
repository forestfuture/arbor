// How closely two runs agree, which says how small a difference between contenders means anything.
import type { Result } from "./run-file.ts";

type Timed = Pick<Result, "contender" | "operation" | "p50Ms">;

interface Agreement {
  contender: string;
  operation: string;
  /** How far the second run's p50 is from the first's, as a part of the first's: 0.05 is 5%. */
  difference: number;
}

const nameOf = ({ contender, operation }: Timed) => `${contender}'s ${operation}`;

/** Each p50's difference between two runs of the same contenders, the furthest apart first. */
export function agreement(first: readonly Timed[], second: readonly Timed[]): Agreement[] {
  const others = new Map(second.map((result) => [nameOf(result), result]));
  const differences = first.map((result) => {
    const other = others.get(nameOf(result));
    if (other === undefined) throw new Error(`Only one of the runs has ${nameOf(result)}`);
    others.delete(nameOf(result));
    const difference = Math.abs(other.p50Ms / result.p50Ms - 1);
    return { contender: result.contender, operation: result.operation, difference };
  });
  const [missing] = others.keys();
  if (missing !== undefined) throw new Error(`Only one of the runs has ${missing}`);
  return differences.toSorted((a, b) => b.difference - a.difference);
}
