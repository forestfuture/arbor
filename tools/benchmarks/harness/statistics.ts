// The figures taken from an operation's samples.

/** The value `percent` of the samples are at or below: one of the samples, never one between two. */
export function percentile(samples: readonly number[], percent: number): number {
  const sorted = samples.toSorted((a, b) => a - b);
  const value = sorted[Math.max(0, Math.ceil((percent / 100) * sorted.length) - 1)];
  if (value === undefined) throw new Error("A percentile needs at least one sample");
  return value;
}
