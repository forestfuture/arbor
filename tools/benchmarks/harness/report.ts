// A run's figures as a web page: a chart for each operation, every figure in a table, and what the run ran on.
import { readFileSync } from "node:fs";
import { type OperationName, operationNames } from "./operations.ts";
import type { D1Result, D1Run, Result, Run } from "./run-file.ts";

/** A result of either kind of run. Only one on Postgres has CPU time, and only one on D1 round trips. */
type Figures = Omit<D1Result, "roundTrips" | "failed"> &
  Partial<Pick<Result, "cpuMs">> &
  Partial<Pick<D1Result, "roundTrips">> & { relative: { cpu?: number } };

const isOnD1 = (run: Run | D1Run): run is D1Run => "database" in run;

/** A figure the page charts: how its results hold it, and its ratio to the raw driver's. */
interface Measure {
  id: "p50" | "cpu";
  label: string;
  of: (result: Figures) => number;
  ratio: (result: Figures) => number;
  /** How far behind the first in a place another ORM can be and share it: 0.03 is 3%. */
  tie: number;
  /** The same in milliseconds, where the clock is too coarse for a part of a small time to mean anything. */
  tieMs?: number;
}

const measures: readonly Measure[] = [
  {
    id: "p50",
    label: "Time (p50)",
    of: ({ p50Ms }) => p50Ms,
    ratio: ({ relative }) => relative.p50,
    tie: 0.03,
  },
  // CPU time moves more between runs than p50 does.
  {
    id: "cpu",
    label: "CPU time",
    of: ({ cpuMs }) => cpuMs!,
    ratio: ({ relative }) => relative.cpu!,
    tie: 0.1,
  },
];

/** The measures a run has: a Worker can't read its own CPU time, so on D1 there's only one. */
const measuresOf = (run: Run | D1Run) =>
  isOnD1(run)
    ? measures.filter(({ id }) => id !== "cpu").map((each) => ({ ...each, tieMs: 0.2 }))
    : measures;

const operationTexts: Record<OperationName, { title: string; about: string }> = {
  "find-by-key": { title: "Find one record", about: "One author by primary key" },
  "filtered-page": {
    title: "Load a page",
    about: "10 posts, filtered by two columns, newest first",
  },
  "load-1000": { title: "Load 1,000 records", about: "1,000 posts, in key order" },
  "load-two-levels": {
    title: "Load two levels",
    about: "50 authors, their posts, and the posts’ comments",
  },
  insert: { title: "Insert one record", about: "One author, returned as saved" },
  create: {
    title: "Create, with validations",
    about: "The insert, plus Arbor’s validations and callbacks",
  },
};

const contenderNames: Record<string, string> = {
  pg: "Raw pg",
  d1: "Raw D1",
  arbor: "Arbor",
  drizzle: "Drizzle",
  "prisma-7": "Prisma 7",
};

const nameOf = (contender: string) => contenderNames[contender] ?? contender;

/** Whether it's the raw driver a run's ORMs are compared with. */
const isBaseline = ({ contender }: Pick<Figures, "contender">) =>
  contender === "pg" || contender === "d1";

/** Text as HTML shows it. */
const escaped = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

const times = (ratio: number) => `${ratio.toFixed(2)}×`;

/** Three significant digits, without an exponent. */
const digits = (value: number) =>
  value.toLocaleString("en-US", { minimumSignificantDigits: 3, maximumSignificantDigits: 3 });

/** The ends of an axis's parts, from 0 to a round number no value passes. */
export function axisTicks(largest: number): number[] {
  const rough = largest / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((each) => each * power).find((each) => each >= rough)!;
  return Array.from({ length: Math.ceil(largest / step) + 1 }, (_, index) =>
    Number((index * step).toPrecision(6)),
  );
}

/** What an operation's chart shows: its own results, and for `create`, those of the insert it's beside. */
function charted(results: readonly Figures[], operation: OperationName): Figures[] {
  const own = results.filter((result) => result.operation === operation);
  const comparedWith = own[0]?.comparedWith ?? operation;
  if (comparedWith === operation) return own;
  return [
    ...own,
    ...results.filter((result) => result.operation === comparedWith && isBaseline(result)),
  ];
}

const ormsFromFastest = (results: readonly Figures[], of: Measure["of"]) =>
  results.filter((result) => !isBaseline(result)).toSorted((a, b) => of(a) - of(b));

/** How Arbor's figure stands beside the fastest of the other ORMs, when there are any. */
function standing(arbor: Figures, others: readonly Figures[], { of }: Measure): string {
  const [fastest] = ormsFromFastest(others, of);
  if (fastest === undefined) return "";
  return ` · ${times(of(arbor) / of(fastest))} ${nameOf(fastest.contender)}`;
}

/** An ORM's place by a measure: 1 is the fastest. */
interface Place {
  place: number;
  isShared: boolean;
}

/**
 * Each ORM's place by a measure. ORMs within its `tie` of the first in a place share it, and the next
 * one's counts them all: 1st, 1st, 3rd. The raw driver has none, nor does an ORM with no other beside it.
 */
function places(results: readonly Figures[], { of, tie, tieMs = 0 }: Measure): Map<Figures, Place> {
  const orms = ormsFromFastest(results, of);
  if (orms.length < 2) return new Map();
  const firsts: number[] = [];
  for (const [index, orm] of orms.entries()) {
    const first = firsts.at(-1);
    const isTied =
      first !== undefined &&
      of(orm) <= Math.max(of(orms[first]!) * (1 + tie), of(orms[first]!) + tieMs);
    firsts.push(isTied ? first : index);
  }
  return new Map(
    orms.map((orm, index) => {
      const first = firsts[index]!;
      const isShared = firsts.filter((each) => each === first).length > 1;
      return [orm, { place: first + 1, isShared }];
    }),
  );
}

const ordinal = (place: number) => `${place}${["st", "nd", "rd"][place - 1] ?? "th"}`;

function placeBadge(placed: Place | undefined): string {
  if (placed === undefined) return "";
  const { place, isShared } = placed;
  return ` <span class="place${place === 1 ? " first" : ""}">${isShared ? "Tied " : ""}${ordinal(place)}</span>`;
}

function bar(value: number, baseline: number, end: number): string {
  return `<div class="track" style="--baseline: ${(baseline / end).toFixed(4)}"><div class="bar" style="--share: ${(value / end).toFixed(4)}"></div></div>`;
}

/** An operation's chart of one measure: Arbor first, then the others from the fastest. */
function chart(results: readonly Figures[], measure: Measure): string {
  const { id, of, ratio } = measure;
  const arbor = results.find(({ contender }) => contender === "arbor")!;
  const others = results.filter((each) => each !== arbor).toSorted((a, b) => of(a) - of(b));
  const ticks = axisTicks(Math.max(...results.map(of)));
  const end = ticks.at(-1)!;
  const raw = results.find(isBaseline)!;
  const baseline = of(raw);
  const placeOf = places(results, measure);
  const rows = others.map(
    (each) => `<div class="figure">
          <span class="name">${escaped(nameOf(each.contender))}${placeBadge(placeOf.get(each))}</span>
          <span class="value"><span class="ratio">${times(ratio(each))}</span> ${digits(of(each))} ms</span>
          ${bar(of(each), baseline, end)}
        </div>`,
  );
  return `<div class="measure ${id}">
        <div class="figure arbor">
          <span class="name">Arbor${placeBadge(placeOf.get(arbor))}</span>
          <span class="value">${digits(of(arbor))}<span class="unit"> ms</span></span>
          ${bar(of(arbor), baseline, end)}
          <span class="note">${times(ratio(arbor))} ${nameOf(raw.contender).replace("Raw", "raw")}${escaped(standing(arbor, others, measure))}</span>
        </div>
        ${rows.join("\n        ")}
        <div class="axis" aria-hidden="true">${ticks.map((tick) => `<span style="--at: ${tick / end}">${tick}</span>`).join("")}</div>
      </div>`;
}

function operationCard(run: Run | D1Run, operation: OperationName): string {
  const { title, about } = operationTexts[operation];
  const results = charted(run.results, operation);
  const over = isOnD1(run) ? run.overLimit.filter((each) => each.operation === operation) : [];
  // Without Arbor or the raw driver there's nothing to compare.
  const canCompare = results.some(isBaseline) && results.some((each) => each.contender === "arbor");
  const overs = over
    .map((each) => {
      const effect = isBaseline(each)
        ? "there’s nothing to compare the ORMs with"
        : "it has no time";
      return `\n      <p class="over">${escaped(nameOf(each.contender))} went over the plan’s limit for CPU time or memory, so ${effect}.</p>`;
    })
    .join("");
  return `<section class="operation">
      <h2>${title}</h2>
      <p class="about">${about}</p>
      ${
        canCompare
          ? measuresOf(run)
              .map((measure) => chart(results, measure))
              .join("\n      ")
          : ""
      }${overs}
    </section>`;
}

/** A column of the table: its title, and its figure in a result. */
type Column = [title: string, figure: (result: Figures) => string];

function columnsOf(run: Run | D1Run): Column[] {
  const ratio = isOnD1(run) ? "× D1" : "× pg";
  const latencies: Column[] = [
    ["p50", ({ p50Ms }) => `${digits(p50Ms)} ms`],
    [ratio, ({ relative }) => times(relative.p50)],
    ["p95", ({ p95Ms }) => `${digits(p95Ms)} ms`],
    [ratio, ({ relative }) => times(relative.p95)],
  ];
  const queries: Column = ["Queries", (result) => String(result.queries)];
  if (isOnD1(run)) {
    return [...latencies, queries, ["Round trips", ({ roundTrips }) => String(roundTrips)]];
  }
  return [
    ...latencies,
    ["CPU", ({ cpuMs }) => `${digits(cpuMs!)} ms`],
    [ratio, ({ relative }) => times(relative.cpu!)],
    queries,
  ];
}

function table(run: Run | D1Run): string {
  const columns = columnsOf(run);
  const row = (result: Figures) =>
    `<tr><th scope="row">${operationTexts[result.operation].title}</th><td>${escaped(nameOf(result.contender))}</td>${columns
      .map(([, figure]) => `<td class="number">${figure(result)}</td>`)
      .join("")}</tr>`;
  return `<details>
    <summary>Every figure, as a table</summary>
    <div class="scroll" tabindex="0" role="region" aria-label="Every figure"><table>
      <thead><tr><th scope="col">Operation</th><th scope="col">Contender</th>${columns
        .map(([column]) => `<th scope="col" class="number">${column}</th>`)
        .join("")}</tr></thead>
      <tbody>
        ${run.results.map(row).join("\n        ")}
      </tbody>
    </table></div>
  </details>`;
}

const postgresFacts = ({ machine, postgres, node }: Run) => ({
  Machine: `${machine.cpu}, ${machine.cores} cores, ${machine.memoryGb} GB, ${machine.system}, Node ${node}`,
  Postgres: postgres.version.split(" ")[0]!,
});

const d1Facts = ({ regions, placements, roundTripMs }: D1Run) => ({
  Database: regions.join(", "),
  Workers: placements.join(", "),
  "One round trip": `${digits(roundTripMs)} ms`,
});

/** How much was measured. */
function amount(run: Run | D1Run): Record<string, string> {
  if (!isOnD1(run)) {
    const { rounds, warmUpRounds } = run.sampling;
    return { Rounds: `${rounds}, after ${warmUpRounds} to warm up` };
  }
  const failed = run.results.reduce((total, result) => total + result.failed, 0);
  return {
    Timings: `${Math.min(...run.results.map(({ samples }) => samples))} or more of each operation`,
    ...(failed > 0 && { "Failed requests": `${failed}, left out` }),
  };
}

/** What the figures depend on: the versions, where it ran, the data and the commit. */
function runFacts(run: Run | D1Run): string {
  const { data, versions } = run;
  const count = (value: number) => value.toLocaleString("en-US");
  const posts = data.authors * data.postsPerAuthor;
  const facts = {
    Versions: Object.entries(versions)
      .map(([contender, packages]) => `${nameOf(contender)} ${Object.values(packages)[0]}`)
      .join(", "),
    ...(isOnD1(run) ? d1Facts(run) : postgresFacts(run)),
    Data: `${count(data.authors)} authors, ${count(posts)} posts, ${count(posts * data.commentsPerPost)} comments`,
    ...amount(run),
    Commit: `${run.commit.slice(0, 9)}${run.hasChanges ? ", with uncommitted changes" : ""}`,
  };
  return `<dl class="run">
    ${Object.entries(facts)
      .map(([name, fact]) => `<div><dt>${name}</dt><dd>${escaped(fact)}</dd></div>`)
      .join("\n    ")}
  </dl>`;
}

/** Inter as the guide's own host serves it, inside the page so that the page is one file. */
const inter = () =>
  readFileSync(
    new URL("../../../site/host/public/fonts/inter-latin.woff2", import.meta.url),
    "base64",
  );

// Bogue's license keeps its file out of the repository and the page (site/theme.css): it's used where
// it's installed, or from the guide's bucket when that allows the page's address.
const fonts =
  () => `@font-face { font-family: "Inter"; font-weight: 400 700; src: url("data:font/woff2;base64,${inter()}") format("woff2"); }
@font-face { font-family: "Bogue"; font-weight: 300; src: local("Bogue Light"), local("Bogue-Light"), url("https://fonts.forestfuture.dev/bogue/bogue-light-webfont.woff2") format("woff2"); }`;

const styles = () => readFileSync(new URL("./report.css", import.meta.url), "utf8");

const measureChoice = () => `    <fieldset class="measures">
      <legend>Show</legend>
      ${measures
        .map(
          ({ id, label }, index) =>
            `<input type="radio" name="measure" id="show-${id}"${index === 0 ? " checked" : ""}><label for="show-${id}">${label}</label>`,
        )
        .join("\n      ")}
    </fieldset>
`;

/** How far the Workers were from the database. Beside it, a round trip takes a few milliseconds. */
const distance = ({ roundTripMs }: D1Run) =>
  roundTripMs < 10 ? "beside" : `a round trip of ${digits(roundTripMs)} ms from`;

/** The whole page, in one file that needs nothing beside it. */
export function report(run: Run | D1Run): string {
  const onD1 = isOnD1(run);
  const listed = onD1 ? [...run.results, ...run.overLimit] : run.results;
  const operations = operationNames.filter((name) =>
    listed.some((each) => each.operation === name),
  );
  const day = new Date(run.date).toLocaleDateString("en-US", {
    dateStyle: "long",
    timeZone: "UTC",
  });
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Arbor beside other ORMs, ${day}</title>
<style>
${fonts()}
${styles()}</style>
</head>
<body>
<main>
  <header class="intro">
    <div>
      <h1>Arbor beside other ORMs</h1>
      <p>${onD1 ? `How long each operation takes in a Worker ${distance(run)} its D1 database, opening the ORM included.` : `<span class="p50">How long each operation takes on Postgres.</span><span class="cpu">The CPU time Node uses for each operation, without Postgres’s own.</span>`} In milliseconds, and shorter is better. Measured on ${day} (UTC).</p>
    </div>
${onD1 ? "" : measureChoice()}  </header>
  <div class="operations">
    ${operations.map((operation) => operationCard(run, operation)).join("\n    ")}
  </div>
  <p class="key"><span><span class="tick"></span>${onD1 ? "Raw D1, the binding" : "Raw pg, the driver"} every ORM here runs on</span><span>1.50× is half as long again as the one it names, or as ${onD1 ? "raw D1" : "raw pg"}</span>${measuresOf(
    run,
  )
    .map(
      ({ id, tie, tieMs }) =>
        `<span class="${id}">ORMs within ${tie * 100}%${tieMs === undefined ? "" : ` or ${tieMs} ms`} of the fastest in a place share it</span>`,
    )
    .join(
      "",
    )}<span>A place can change between runs: compare two before trusting it</span>${onD1 ? "" : `<span class="cpu">Drizzle loads two levels with one query that builds the result in Postgres, so less of that work counts here</span>`}</p>
  ${table(run)}
  ${runFacts(run)}
</main>
</body>
</html>
`;
}
