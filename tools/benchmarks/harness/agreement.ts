// How closely runs agree, which says how small a difference between contenders means anything.
import type { Result } from "./run-file.ts";

type Timed = Pick<Result, "contender" | "operation" | "p50Ms">;

interface Agreement {
  contender: string;
  operation: string;
  /** How far the slowest run's p50 is from the fastest's, as a part of the fastest's: 0.05 is 5%. */
  difference: number;
}

const nameOf = ({ contender, operation }: Timed) => `${contender}'s ${operation}`;

/** Each p50's difference across runs of the same contenders, the furthest apart first. */
export function agreement(runs: readonly (readonly Timed[])[]): Agreement[] {
  const byName = new Map<string, Timed[]>();
  for (const result of runs.flat()) {
    const name = nameOf(result);
    byName.set(name, [...(byName.get(name) ?? []), result]);
  }
  const differences = [...byName].map(([name, results]) => {
    if (results.length !== runs.length) throw new Error(`Not every run has ${name}`);
    const { contender, operation } = results[0]!;
    const p50s = results.map(({ p50Ms }) => p50Ms);
    return { contender, operation, difference: Math.max(...p50s) / Math.min(...p50s) - 1 };
  });
  return differences.toSorted((a, b) => b.difference - a.difference);
}
