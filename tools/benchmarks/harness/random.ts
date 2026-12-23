// Seeded random numbers, so every contender gets the same inputs, and a run can be repeated.

/** A number from 0 up to 1, excluding 1, as `Math.random` gives. */
export type Random = () => number;

/** The same sequence of numbers for the same seed (mulberry32). */
export function seededRandom(seed: number): Random {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** A whole number from `from` to `to`, including both. */
export function integerBetween(from: number, to: number, random: Random): number {
  return from + Math.floor(random() * (to - from + 1));
}

/** The items in a random order, each order as likely as any other. */
export function shuffled<T>(items: readonly T[], random: Random): T[] {
  const result = [...items];
  for (let last = result.length - 1; last > 0; last--) {
    const other = integerBetween(0, last, random);
    [result[last], result[other]] = [result[other]!, result[last]!];
  }
  return result;
}
