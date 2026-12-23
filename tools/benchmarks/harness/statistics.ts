// The figures taken from an operation's samples, and how they compare with raw `pg`'s.
import type { Batch } from "./measure.ts";

/** An operation's times, over every batch of its samples. */
export interface Times {
  p50Ms: number;
  p95Ms: number;
  /** The process's CPU time for each operation, on average. */
  cpuMs: number;
}

/** Each figure divided by the baseline's: 2 is twice as much. */
export interface Relative {
  queries: number;
  p50: number;
  p95: number;
  cpu: number;
}

/** The value `percent` of the samples are at or below: one of the samples, never one between two. */
export function percentile(samples: readonly number[], percent: number): number {
  const sorted = samples.toSorted((a, b) => a - b);
  const value = sorted[Math.max(0, Math.ceil((percent / 100) * sorted.length) - 1)];
  if (value === undefined) throw new Error("A percentile needs at least one sample");
  return value;
}

export function summarize(batches: readonly Batch[]): Times & { samples: number } {
  const latencies = batches.flatMap(({ latenciesMs }) => latenciesMs);
  const cpuMs = batches.reduce((total, batch) => total + batch.cpuMs, 0);
  return {
    samples: latencies.length,
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    cpuMs: cpuMs / latencies.length,
  };
}

export function relativeTo(
  baseline: Times & { queries: number },
  figures: Times & { queries: number },
): Relative {
  return {
    queries: figures.queries / baseline.queries,
    p50: figures.p50Ms / baseline.p50Ms,
    p95: figures.p95Ms / baseline.p95Ms,
    cpu: figures.cpuMs / baseline.cpuMs,
  };
}
