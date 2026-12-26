// How the benchmarks' harness samples and summarizes (#941), on a fake clock with no database.
import { describe, expect, test } from "vite-plus/test";
import { agreement } from "../../tools/benchmarks/harness/agreement.ts";
import { measure, type Clock } from "../../tools/benchmarks/harness/measure.ts";
import type { OperationName } from "../../tools/benchmarks/harness/operations.ts";
import { seededRandom, shuffled } from "../../tools/benchmarks/harness/random.ts";
import {
  percentile,
  percentileOfWhole,
  relativeTo,
  summarize,
} from "../../tools/benchmarks/harness/statistics.ts";
import { turns } from "../../tools/benchmarks/harness/turns.ts";

/** A clock that only moves when told to: `pass` adds to the time, and to the CPU time used. */
function fakeClock(): Clock & { pass(ms: number, cpuMs: number): void } {
  let now = 1000;
  let cpu = 50;
  return {
    now: () => now,
    cpu: () => cpu,
    pass(ms, cpuMs) {
      now += ms;
      cpu += cpuMs;
    },
  };
}

describe("measure()", () => {
  test("times each call, and the CPU time of them all", async () => {
    const clock = fakeClock();
    const batch = await measure(async (ms: number) => clock.pass(ms, ms / 2), [4, 10, 6], {
      clock,
    });

    expect(batch).toEqual({ latenciesMs: [4, 10, 6], cpuMs: 10 });
  });

  test("leaves the first calls out when they only warm up", async () => {
    const clock = fakeClock();
    const given: number[] = [];
    const run = async (ms: number) => {
      given.push(ms);
      clock.pass(ms, ms / 2);
    };
    const batch = await measure(run, [90, 80, 4, 6], { clock, untimed: 2 });

    expect(given).toEqual([90, 80, 4, 6]);
    expect(batch).toEqual({ latenciesMs: [4, 6], cpuMs: 5 });
  });
});

describe("percentileOfWhole()", () => {
  /** What a clock of whole milliseconds says of `count` times around `ms`, each started at another part of one. */
  const clocked = (ms: number, count = 90) =>
    Array.from({ length: count }, (_, index) => {
      const started = 1000 + index / count;
      const jittered = ms + ((index * 7) % 10) / 10 - 0.45;
      return Math.floor(started + jittered) - Math.floor(started);
    });

  test("tells times apart that a whole millisecond can't", () => {
    for (const ms of [2, 2.3, 2.5, 2.8, 7.4]) {
      expect(Math.abs(percentileOfWhole(clocked(ms), 50) - ms)).toBeLessThan(0.2);
    }
  });

  test("gives the time itself when every sample is at it", () => {
    expect(percentileOfWhole([5, 5, 5, 5], 50)).toBe(5);
  });
});

describe("percentile()", () => {
  const samples = [30, 10, 50, 20, 40, 60, 70, 80, 100, 90];

  test("gives the sample that half are at or below", () => {
    expect(percentile(samples, 50)).toBe(50);
  });

  test("gives the sample that 95% are at or below", () => {
    expect(percentile(samples, 95)).toBe(100);
  });

  test("gives a lone sample at any percent", () => {
    expect(percentile([7], 50)).toBe(7);
    expect(percentile([7], 95)).toBe(7);
  });

  test("refuses no samples", () => {
    expect(() => percentile([], 50)).toThrow("at least one sample");
  });
});

describe("summarize()", () => {
  test("takes its percentiles over every batch's samples, and CPU time per operation", () => {
    const figures = summarize([
      { latenciesMs: [1, 2], cpuMs: 1 },
      { latenciesMs: [3, 40], cpuMs: 5 },
    ]);

    expect(figures).toEqual({ samples: 4, p50Ms: 2, p95Ms: 40, cpuMs: 1.5 });
  });
});

describe("relativeTo()", () => {
  test("divides each figure by the baseline's", () => {
    const relative = relativeTo(
      { queries: 1, p50Ms: 2, p95Ms: 8, cpuMs: 0.5 },
      { queries: 3, p50Ms: 3, p95Ms: 8, cpuMs: 2 },
    );

    expect(relative).toEqual({ queries: 3, p50: 1.5, p95: 1, cpu: 4 });
  });
});

describe("shuffled()", () => {
  const names = ["a", "b", "c", "d", "e"];

  test("keeps every item, and leaves the list it's given as it was", () => {
    const result = shuffled(names, seededRandom(3));

    expect(result.toSorted()).toEqual(["a", "b", "c", "d", "e"]);
    expect(names).toEqual(["a", "b", "c", "d", "e"]);
  });

  test("puts each item first about as often as any other", () => {
    const random = seededRandom(3);
    const firsts = Array.from({ length: 5000 }, () => shuffled(names, random)[0]);

    for (const name of names) {
      const times = firsts.filter((first) => first === name).length;
      expect(times).toBeGreaterThan(850);
      expect(times).toBeLessThan(1150);
    }
  });
});

describe("turns()", () => {
  const all = [
    ...turns({ rounds: 6, operations: ["find-by-key", "insert"], random: seededRandom(3) }, [
      "pg",
      "arbor",
      "drizzle",
    ]),
  ];

  test("gives every contender one turn at each operation in each round", () => {
    expect(all).toHaveLength(6 * 2 * 3);
    for (let start = 0; start < all.length; start += 3) {
      const group = all.slice(start, start + 3);
      expect(new Set(group.map(({ operation }) => operation)).size).toBe(1);
      expect(group.map(({ contender }) => contender).toSorted()).toEqual([
        "arbor",
        "drizzle",
        "pg",
      ]);
    }
  });

  test("changes the contenders' order from round to round", () => {
    const orders = Array.from({ length: 12 }, (_, group) =>
      all
        .slice(group * 3, group * 3 + 3)
        .map(({ contender }) => contender)
        .join(),
    );

    expect(new Set(orders).size).toBeGreaterThan(2);
  });
});

describe("agreement()", () => {
  const result = (contender: string, operation: OperationName, p50Ms: number) => ({
    contender,
    operation,
    p50Ms,
  });

  test("gives how far apart the runs' p50s are, the furthest first", () => {
    const runs = [
      [result("pg", "insert", 2), result("arbor", "insert", 4)],
      [result("pg", "insert", 2.1), result("arbor", "insert", 5)],
      [result("pg", "insert", 2), result("arbor", "insert", 4.5)],
    ];

    expect(agreement(runs)).toEqual([
      { contender: "arbor", operation: "insert", difference: 0.25 },
      { contender: "pg", operation: "insert", difference: expect.closeTo(0.05) },
    ]);
  });

  test("refuses runs of different contenders", () => {
    expect(() => agreement([[result("pg", "insert", 2)], []])).toThrow(
      "Not every run has pg's insert",
    );
  });
});
