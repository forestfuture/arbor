// The web page made from a benchmark run (#959), with no database.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import type { OperationName } from "../../tools/benchmarks/harness/operations.ts";
import { writeReport } from "../../tools/benchmarks/harness/report-file.ts";
import { axisTicks, report } from "../../tools/benchmarks/harness/report.ts";
import {
  type D1Result,
  type D1Run,
  writeRun,
  type Result,
  type Run,
} from "../../tools/benchmarks/harness/run-file.ts";
import { scratchDirs } from "../support/scratch.ts";
import { smallData, smallSampling } from "./small-run.ts";

const scratch = scratchDirs();

/** A result beside a raw pg whose p50, p95 and CPU time are 2, 6 and 1 ms, so no two of its ratios are alike. */
function result(contender: string, p50Ms: number, cpuMs: number): Result {
  return {
    contender,
    operation: "load-1000",
    comparedWith: "load-1000",
    doesMoreWork: false,
    samples: 10,
    queries: 1,
    p50Ms,
    p95Ms: p50Ms + 4,
    cpuMs,
    relative: { queries: 1, p50: p50Ms / 2, p95: (p50Ms + 4) / 6, cpu: cpuMs },
  };
}

// Arbor's p50 is the slowest, and Drizzle's CPU time is above Prisma's, though its p50 is below.
const run: Run = {
  format: 1,
  date: "2026-12-23T23:30:00.000Z",
  commit: "9fb95279b0000000000000000000000000000000",
  hasChanges: false,
  versions: {
    pg: { pg: "8.23.1" },
    arbor: { "@forestfuture/arbor": "0.19.5", pg: "8.23.1" },
    drizzle: { "drizzle-orm": "0.45.4", pg: "8.23.1" },
    "prisma-7": { "@prisma/client": "7.10.1", "@prisma/adapter-pg": "7.10.1" },
  },
  node: "v24.16.0",
  machine: { cpu: "A CPU", cores: 8, memoryGb: 32, system: "linux 6.1 x64" },
  postgres: { version: "17.11 (Debian 17.11-1)", settings: { fsync: "on" } },
  data: smallData,
  sampling: smallSampling,
  turnSeed: 7,
  results: [
    result("pg", 2, 1),
    result("arbor", 6, 3.5),
    result("prisma-7", 5, 2),
    result("drizzle", 4, 2.5),
  ],
};

/** The text a piece of the page shows: what's outside its tags. */
const shown = (html: string) =>
  [...html.matchAll(/(?:^|>)([^<]*)/g)].map(([, text]) => text).join("");

/** The page's elements of a class, as the text each shows. */
function texts(page: string, element: string, className: string): string[] {
  const pattern = new RegExp(
    `<${element} class="${className}">(.*?)</${element}>(?!</${element}>)`,
    "gs",
  );
  return [...page.matchAll(pattern)].map(([, content]) => shown(content!));
}

/** One measure's chart: the page from where it starts to where the next one does. */
const chartOf = (page: string, measure: "p50" | "cpu") =>
  page.split('<div class="measure ').find((part) => part.startsWith(`${measure}"`))!;

/** Each contender a chart names, with its place where it has one. */
const names = (chart: string) =>
  [...chart.matchAll(/<span class="name">(.*?)<\/span>\n/g)].map(([, name]) => shown(name!));

/** Each figure a chart prints, with its ratio to raw pg's where it has one. */
const values = (chart: string) =>
  [...chart.matchAll(/<span class="value">(.*?ms)/gs)].map(([, value]) => shown(value!));

const shares = (chart: string) =>
  [...chart.matchAll(/--share: ([\d.]+)/g)].map(([, share]) => Number(share));

describe("a run's page", () => {
  test("shows Arbor first, then the others from the fastest, by each measure", () => {
    const page = report(run);

    expect(names(chartOf(page, "p50"))).toEqual([
      "Arbor 3rd",
      "Raw pg",
      "Drizzle 1st",
      "Prisma 7 2nd",
    ]);
    expect(names(chartOf(page, "cpu"))).toEqual([
      "Arbor 3rd",
      "Raw pg",
      "Prisma 7 1st",
      "Drizzle 2nd",
    ]);
  });

  test("gives ORMs a shared place when they're within 3% by p50, or 10% by CPU time", () => {
    const page = report({
      ...run,
      results: [
        result("pg", 1, 1),
        result("arbor", 1.03, 1.1),
        result("drizzle", 1, 1),
        result("prisma-7", 1.04, 1.11),
      ],
    });

    const placed = ["Arbor Tied 1st", "Raw pg", "Drizzle Tied 1st", "Prisma 7 3rd"];
    expect(names(chartOf(page, "p50"))).toEqual(placed);
    expect(names(chartOf(page, "cpu"))).toEqual(placed);
  });

  test("marks every ORM that's first, and no other", () => {
    const marked = (results: Result[]) =>
      [
        ...chartOf(report({ ...run, results }), "p50").matchAll(
          /<span class="name">(\w+)[^<]*<span class="place first">/g,
        ),
      ].map(([, name]) => name);

    expect(marked(run.results)).toEqual(["Drizzle"]);
    expect(marked([...run.results.slice(0, 3), result("drizzle", 5, 2.5)])).toEqual([
      "Prisma",
      "Drizzle",
    ]);
  });

  test("measures a tie from the first in the place, not from the one before", () => {
    const page = report({
      ...run,
      results: [
        result("pg", 1, 1),
        result("arbor", 2.05, 1),
        result("drizzle", 2, 1),
        result("prisma-7", 2.1, 1),
      ],
    });

    expect(names(chartOf(page, "p50"))).toEqual([
      "Arbor Tied 1st",
      "Raw pg",
      "Drizzle Tied 1st",
      "Prisma 7 3rd",
    ]);
  });

  test("compares Arbor with raw pg and with the fastest other ORM", () => {
    const page = report(run);

    expect(texts(chartOf(page, "p50"), "span", "note")).toEqual(["3.00× raw pg · 1.50× Drizzle"]);
    expect(texts(chartOf(page, "cpu"), "span", "note")).toEqual(["3.50× raw pg · 1.75× Prisma 7"]);
  });

  test("prints each contender's own figure and ratio, by each measure", () => {
    const page = report(run);

    expect(values(chartOf(page, "p50"))).toEqual([
      "6.00 ms",
      "1.00× 2.00 ms",
      "2.00× 4.00 ms",
      "2.50× 5.00 ms",
    ]);
    expect(values(chartOf(page, "cpu"))).toEqual([
      "3.50 ms",
      "1.00× 1.00 ms",
      "2.00× 2.00 ms",
      "2.50× 2.50 ms",
    ]);
  });

  test("draws each bar from zero, as long as its figure on its measure's axis", () => {
    const chart = chartOf(report(run), "p50");

    expect(shares(chart)).toEqual([1, 0.3333, 0.6667, 0.8333]);
    expect(chart.match(/--baseline: [\d.]+/g)).toEqual(Array(4).fill("--baseline: 0.3333"));
    expect(shares(chartOf(report(run), "cpu"))).toEqual([0.875, 0.25, 0.5, 0.625]);
  });

  test("shows create, which only Arbor has, beside raw pg's insert", () => {
    const as = (each: Result, operation: OperationName): Result => ({
      ...each,
      operation,
      comparedWith: "insert",
      doesMoreWork: operation === "create",
    });
    const results = [
      ...run.results.map((each) => as(each, "insert")),
      as(result("arbor", 7, 4), "create"),
    ];
    const [, , create] = report({ ...run, results }).split('<section class="operation">');

    expect(names(chartOf(create!, "p50"))).toEqual(["Arbor", "Raw pg"]);
    expect(texts(chartOf(create!, "p50"), "span", "note")).toEqual(["3.50× raw pg"]);
  });

  test("lists every figure in its table", () => {
    const rows = [...report(run).matchAll(/<tr><th scope="row">.*?<\/tr>/g)].map(([row]) =>
      [...row.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map(([, cell]) => cell),
    );

    expect(rows).toHaveLength(4);
    expect(rows[1]).toEqual([
      "Load 1,000 records",
      "Arbor",
      "6.00 ms",
      "3.00×",
      "10.0 ms",
      "1.67×",
      "3.50 ms",
      "3.50×",
      "1",
    ]);
  });

  test("gives every contender's version, raw pg's included", () => {
    expect(report(run)).toContain("Raw pg 8.23.1, Arbor 0.19.5, Drizzle 0.45.4, Prisma 7 7.10.1");
  });

  test("says when the commit had changes it doesn't hold", () => {
    expect(report(run)).not.toContain("uncommitted");
    expect(report({ ...run, hasChanges: true })).toContain("9fb95279b, with uncommitted changes");
  });

  test("escapes the machine's name for its CPU", () => {
    const page = report({ ...run, machine: { ...run.machine, cpu: "<b>A & B</b>" } });

    expect(page).toContain("&lt;b>A &amp; B&lt;/b>");
    expect(page).not.toContain("<b>");
  });

  test("is written beside the run's file", () => {
    const file = join(scratch("benchmarks-"), "run.json");
    writeRun(file, run);

    const page = writeReport(file);

    expect(page).toBe(file.replace("run.json", "run.html"));
    expect(readFileSync(page, "utf8")).toBe(report(run));
  });
});

describe("axisTicks()", () => {
  test.for([
    [0.302, [0, 0.1, 0.2, 0.3, 0.4]],
    [0.0834, [0, 0.025, 0.05, 0.075, 0.1]],
    [2.76, [0, 1, 2, 3]],
    [10, [0, 2.5, 5, 7.5, 10]],
    [14.5, [0, 5, 10, 15]],
  ] as const)("ends the axis for %d at the next round number", ([largest, ticks]) => {
    expect(axisTicks(largest)).toEqual(ticks);
  });
});

describe("the page of a run on D1", () => {
  const d1Result = (contender: string, p50Ms: number, roundTrips = 1): D1Result => {
    const { cpuMs: _, relative, ...figures } = result(contender, p50Ms, 1);
    const { cpu: __, ...others } = relative;
    return { ...figures, relative: others, roundTrips, failed: 0 };
  };
  const d1Run: D1Run = {
    format: 1,
    database: "d1",
    date: run.date,
    commit: run.commit,
    hasChanges: false,
    versions: { arbor: { "@forestfuture/arbor": "0.19.5" } },
    data: smallData,
    turnSeed: 7,
    regions: ["WNAM"],
    placements: ["remote-SEA"],
    roundTripMs: 4.2,
    results: [
      d1Result("d1", 2),
      d1Result("arbor", 6),
      d1Result("drizzle", 4),
      d1Result("prisma-7", 8, 8),
    ],
    overLimit: [],
  };

  test("compares the ORMs with the raw binding, by time alone", () => {
    const page = report(d1Run);

    expect(names(chartOf(page, "p50"))).toEqual([
      "Arbor 2nd",
      "Raw D1",
      "Drizzle 1st",
      "Prisma 7 3rd",
    ]);
    expect(texts(chartOf(page, "p50"), "span", "note")).toEqual(["3.00× raw D1 · 1.50× Drizzle"]);
    expect(page).not.toContain('class="measure cpu"');
    expect(page).not.toContain("<fieldset");
    expect(page).not.toMatch(/Postgres|raw pg/i);
  });

  test("gives ORMs a shared place when the clock can't tell them apart", () => {
    const page = report({
      ...d1Run,
      results: [d1Result("d1", 1), d1Result("arbor", 2.2), d1Result("drizzle", 2)],
    });

    expect(names(chartOf(page, "p50"))).toEqual(["Arbor Tied 1st", "Raw D1", "Drizzle Tied 1st"]);
  });

  test("lists the round trips, and where it ran", () => {
    const page = report(d1Run);

    const rows = [...page.matchAll(/<tr><th scope="row">.*?<\/tr>/g)].map(([row]) =>
      [...row.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map(([, cell]) => cell),
    );
    expect(rows[3]).toEqual([
      "Load 1,000 records",
      "Prisma 7",
      "8.00 ms",
      "4.00×",
      "12.0 ms",
      "2.00×",
      "1",
      "8",
    ]);
    for (const fact of ["WNAM", "remote-SEA", "4.20 ms", "Arbor 0.19.5"]) {
      expect(page).toContain(fact);
    }
  });

  test("says how far the Workers were from the database, unless it was beside them", () => {
    expect(report(d1Run)).toContain("in a Worker beside its D1 database");
    expect(report({ ...d1Run, roundTripMs: 37.1 })).toContain(
      "in a Worker a round trip of 37.1 ms from its D1 database",
    );
  });

  test("says which contender went over the CPU limit, and charts the others", () => {
    const page = report({
      ...d1Run,
      results: d1Run.results.slice(0, 3),
      overLimit: [{ contender: "prisma-7", operation: "load-1000" }],
    });

    expect(names(chartOf(page, "p50"))).toEqual(["Arbor 2nd", "Raw D1", "Drizzle 1st"]);
    expect(texts(page, "p", "over")).toEqual([
      "Prisma 7 went over the plan’s limit for CPU time or memory, so it has no time.",
    ]);
  });

  test("says when the raw binding went over the limit, since nothing is compared then", () => {
    const page = report({
      ...d1Run,
      results: [],
      overLimit: [{ contender: "d1", operation: "load-1000" }],
    });

    expect(texts(page, "p", "over")).toEqual([
      "Raw D1 went over the plan’s limit for CPU time or memory, so there’s nothing to compare the ORMs with.",
    ]);
  });

  test("has no chart for an operation Arbor went over the CPU limit on", () => {
    const page = report({
      ...d1Run,
      results: d1Run.results.filter(({ contender }) => contender !== "arbor"),
      overLimit: [{ contender: "arbor", operation: "load-1000" }],
    });

    expect(page).not.toContain('class="measure');
    expect(texts(page, "p", "over")).toEqual([
      "Arbor went over the plan’s limit for CPU time or memory, so it has no time.",
    ]);
  });
});
