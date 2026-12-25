// Times the ORMs on deployed Workers beside a real D1 database, as `vp run bench:d1:remote` does: checks and counts them locally, creates the database and the Workers, times each operation, then deletes them. The README says how to set it up.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { cloudflare } from "./harness/d1/cloudflare.ts";
import { countLocally, type LocalCounts } from "./harness/d1/count-locally.ts";
import { type DeployedContender, headersWith, timeWorkers } from "./harness/d1/time-workers.ts";
import { d1Contenders, setUpStatements, wranglerConfig } from "./harness/d1/workers.ts";
import { commit, versionsOf } from "./harness/environment.ts";
import { isWrite } from "./harness/operations.ts";
import { keepAwake } from "./harness/keep-awake.ts";
import { openPage } from "./harness/open-page.ts";
import { writeReport } from "./harness/report-file.ts";
import { type D1Run, writeRun } from "./harness/run-file.ts";
import { steps } from "./harness/steps.ts";

/** Fewer authors than bench:d1's: filling the tables with those takes more than a free day's writes. */
const data = { authors: 300, postsPerAuthor: 10, commentsPerPost: 5 };
/** About half of what Workers Free allows an account in a day: its other Workers share the rest. */
const dailyShare = { rowsRead: 2_500_000, rowsWritten: 50_000 };
/** Where D1 is asked to put the database: western North America, but not where in it. */
const databaseLocation = "wnam";
/** Cloudflare's data centers there, and the cloud region nearest each, which is how a Worker is placed. */
const regionBeside: Record<string, string> = {
  SEA: "aws:us-west-2",
  PDX: "aws:us-west-2",
  SJC: "aws:us-west-1",
  SFO: "aws:us-west-1",
  LAX: "gcp:us-west2",
  SAN: "gcp:us-west2",
  LAS: "gcp:us-west4",
  PHX: "azure:westus3",
  SLC: "gcp:us-west3",
  DEN: "gcp:us-west3",
};
const timeLimitMinutes = 45;
/** What this makes, and nothing else in the account: when the run started, then its own characters. */
const madeHere = /^(arbor-bench-(\d{14})-[0-9a-f]{6})(?:-|$)/;

const packages: Record<string, string[]> = {
  arbor: ["@forestfuture/arbor"],
  drizzle: ["drizzle-orm"],
  "prisma-7": ["@prisma/client", "@prisma/adapter-d1"],
};

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const { values } = parseArgs({
  options: {
    file: { type: "string" },
    "no-open": { type: "boolean", default: false },
    samples: { type: "string", default: "90" },
  },
});
const samples = Number(values.samples);
// The first timing of each copy of a Worker is left out, so one isn't enough.
if (!Number.isInteger(samples) || samples < 5) {
  fail(`--samples takes a whole number of 5 or more, not ${values.samples}`);
}
const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: apiToken } = process.env;
if (!account || !apiToken) {
  fail("Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN. The README says how.");
}
const api = cloudflare({
  account,
  token: apiToken,
  api: process.env["CLOUDFLARE_API_BASE_URL"], // Wrangler's own variable
});

const stop = new AbortController();
const { run, isStopped } = steps({
  onStop: () => {
    console.log("\nStopping. Wait until everything is deleted.");
    stop.abort(new Error("Stopped."));
  },
});

/** Throws if the run would use more than its share of a day's rows. */
function checkShare({ byContender, rowsWritten, rowsRead: rowsReadToFill }: LocalCounts): void {
  const counts = [...byContender.values()].flatMap((each) => [...each]);
  const writes = counts.filter(([operation]) => isWrite(operation)).length * samples;
  const planned = {
    // The delete after each write reads a row or two.
    rowsRead: counts.reduce(
      (total, [, { rowsRead }]) => total + rowsRead * samples,
      rowsReadToFill + writes * 2,
    ),
    // Each write is an author and its unique email's index, inserted, then deleted.
    rowsWritten: rowsWritten + writes * 4,
  };
  for (const [kind, verb] of [
    ["rowsRead", "Reads"],
    ["rowsWritten", "Writes"],
  ] as const) {
    const [count, share] = [planned, dailyShare].map((each) => each[kind].toLocaleString("en-US"));
    console.log(`${verb} about ${count} rows. A run may use ${share}`);
    if (planned[kind] > dailyShare[kind]) {
      throw new Error("That's more than its share of the account's day. Lower --samples.");
    }
  }
}

const startedAt = new Date();
const stamp = startedAt.toISOString().replaceAll(/\D/g, "").slice(0, 14);
const name = `arbor-bench-${stamp}-${randomBytes(3).toString("hex")}`;
/** What the Workers ask of a request: they're on the public internet while this runs. */
const token = randomUUID();
const scratch = mkdtempSync(join(tmpdir(), "arbor-d1-"));

/**
 * Deletes the Workers and databases of the runs `isDue` picks, by a run's name and when it started.
 * Returns the names it found, and throws once it has tried each when one wasn't deleted.
 */
async function deleteMade(isDue: (run: string, stamp: string) => boolean): Promise<string[]> {
  const isDueName = (each: string) => {
    const [, made, madeAt] = madeHere.exec(each) ?? [];
    return made !== undefined && isDue(made, madeAt!);
  };
  const workers = (await api.workers()).filter(isDueName);
  const databases = (await api.databases("arbor-bench-")).filter((each) => isDueName(each.name));
  const deleted = await Promise.allSettled([
    ...workers.map((worker) => api.deleteWorker(worker)),
    ...databases.map(({ id }) => api.deleteDatabase(id)),
  ]);
  const refused = deleted.filter((each) => each.status === "rejected");
  if (refused.length > 0) {
    throw new Error(refused.map(({ reason }) => (reason as Error).message).join(", "));
  }
  return [...workers, ...databases.map((each) => each.name)];
}

/** Deploys a contender's Worker to the cloud region `placedIn`, and returns its address. */
async function deploy(
  contender: string,
  folder: URL,
  databaseId: string,
  placedIn: string,
): Promise<string> {
  const worker = `${name}-${contender}`;
  const config = join(scratch, `${worker}.json`);
  const output = join(scratch, `${worker}.ndjson`);
  const { compatibility_date, compatibility_flags = [] } = wranglerConfig(folder);
  writeFileSync(
    config,
    JSON.stringify({
      name: worker,
      main: fileURLToPath(new URL("contender.ts", folder)),
      compatibility_date,
      compatibility_flags,
      account_id: account,
      workers_dev: true,
      preview_urls: false,
      placement: { region: placedIn },
      vars: { TOKEN: token },
      d1_databases: [{ binding: "DB", database_name: name, database_id: databaseId }],
    }),
  );
  // Not stoppable: stopped halfway, Cloudflare could still make the Worker after it was looked for.
  const { succeeded } = await run("wrangler", ["deploy", "--config", config], {
    stoppable: false,
    capture: true,
    timeLimitMs: 3 * 60 * 1000,
    env: {
      ...process.env,
      WRANGLER_OUTPUT_FILE_PATH: output,
      WRANGLER_SEND_METRICS: "false",
      WRANGLER_HIDE_BANNER: "true",
    },
  });
  if (!succeeded) throw new Error(`Couldn't deploy ${worker}.`);
  const entries = readFileSync(output, "utf8").trim().split("\n");
  const deployed = entries
    .map((entry) => JSON.parse(entry) as { type: string; targets?: string[] })
    .find(({ type }) => type === "deploy");
  const url = deployed?.targets?.[0];
  if (url === undefined) throw new Error(`Wrangler gave no address for ${worker}.`);
  return url;
}

/** Waits until the Worker answers: a new address takes a while to work everywhere. */
async function waitFor(url: string): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt++) {
    stop.signal.throwIfAborted();
    try {
      const timeout = AbortSignal.timeout(10_000);
      const { ok } = await fetch(url, {
        headers: headersWith(token),
        signal: AbortSignal.any([stop.signal, timeout]),
      });
      if (ok) return;
    } catch {
      // Not there yet, or stopped, which the next attempt throws for.
    }
    await sleep(2000);
  }
  throw new Error(`${url} never answered.`);
}

async function timeOnCloudflare({ byContender }: LocalCounts): Promise<D1Run> {
  console.log(`Creating ${name}, a database and ${d1Contenders.size} Workers`);
  const databaseId = await api.createDatabase(name, databaseLocation);
  const dataCenter = await api.dataCenterOf(databaseId);
  const placedIn = regionBeside[dataCenter ?? ""] ?? regionBeside["SEA"]!;
  console.log(
    `The database is in ${dataCenter ?? "a place D1 doesn't say"}, the Workers near ${placedIn}`,
  );
  const contenders: DeployedContender[] = [];
  for (const [contender, folder] of d1Contenders) {
    stop.signal.throwIfAborted();
    const url = await deploy(contender, folder, databaseId, placedIn);
    contenders.push({ name: contender, url, sends: byContender.get(contender)! });
  }
  for (const { url } of contenders) await waitFor(url);
  // Last, since it takes much of a day's writes, which a failed deploy would waste.
  for (const statement of setUpStatements(data)) {
    stop.signal.throwIfAborted();
    await api.query(databaseId, statement);
  }
  const timings = await timeWorkers({
    contenders,
    data,
    samples,
    token,
    restore: () => api.query(databaseId, `DELETE FROM authors WHERE id > ${data.authors}`),
    signal: stop.signal,
    onProgress: (message) => console.log(message),
  });
  const modules = [...d1Contenders]
    .filter(([contender]) => contender in packages)
    .map(([contender, folder]) => ({
      name: contender,
      module: new URL("contender.ts", folder),
      packages: packages[contender]!,
    }));
  return {
    format: 1,
    database: "d1",
    date: startedAt.toISOString(),
    ...commit(),
    versions: versionsOf(modules),
    data,
    ...timings,
  };
}

function printed({ results, overLimit }: D1Run): string {
  const line = (cells: string[]) => cells.map((cell) => cell.padEnd(18)).join("");
  return [
    line(["", "", "p50", "p95", "queries", "round trips"]),
    ...results.map((each) =>
      line([
        each.operation,
        each.contender,
        `${each.p50Ms.toFixed(1)} ms ${each.relative.p50.toFixed(2)}x`,
        `${each.p95Ms.toFixed(1)} ms`,
        String(each.queries),
        String(each.roundTrips),
      ]),
    ),
    ...overLimit.map((each) => line([each.operation, each.contender, "over the plan's limit"])),
  ].join("\n");
}

/**
 * Deletes what this run made, trying for a few minutes, and returns whether it's gone. One look that
 * finds nothing doesn't say so: a list can lag, and a request that seemed to fail can still finish.
 */
async function deleteOwn(): Promise<boolean> {
  let emptyLooks = 0;
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      const found = await deleteMade((made) => made === name);
      emptyLooks = found.length === 0 ? emptyLooks + 1 : 0;
      if (emptyLooks === 4) return true;
    } catch (error) {
      emptyLooks = 0;
      console.error(`Couldn't delete everything yet: ${(error as Error).message}`);
    }
    await sleep(attempt < 8 ? 2000 : 15_000);
  }
  return false;
}

const limit = setTimeout(
  () => stop.abort(new Error(`Stopped: this ran for ${timeLimitMinutes} minutes.`)),
  timeLimitMinutes * 60 * 1000,
);
keepAwake(); // Asleep, this couldn't delete what it makes.
let mayExist = false;
try {
  const counts = await countLocally(data);
  checkShare(counts);
  stop.signal.throwIfAborted();
  if (!(await api.hasSubdomain())) {
    // Wrangler can register one unasked, and it would stay.
    throw new Error("The account has no workers.dev subdomain. The README says how to set it up.");
  }
  // Older than any run still going, by the time in their names.
  const anHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString().replaceAll(/\D/g, "");
  const leftBehind = await deleteMade((_, madeAt) => madeAt < anHourAgo.slice(0, 14));
  if (leftBehind.length > 0) console.log(`Deleted an earlier run's ${leftBehind.join(", ")}`);
  mayExist = true;
  const result = await timeOnCloudflare(counts);
  const file = values.file ?? fileURLToPath(new URL(`./results/d1-${stamp}.json`, import.meta.url));
  mkdirSync(dirname(file), { recursive: true });
  writeRun(file, result);
  const page = writeReport(file);
  console.log(`\n${printed(result)}\n\nWrote ${file}\nand its page, ${page}`);
  if (!values["no-open"]) openPage(page);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
clearTimeout(limit);
if (mayExist) {
  if (await deleteOwn()) {
    console.log(`Deleted ${name}, its database and Workers.`);
  } else {
    console.error(
      `COULDN'T DELETE EVERYTHING. Delete the Workers and the D1 database named ${name} in Cloudflare's dashboard. The next run tries too, an hour from now or later.`,
    );
    process.exitCode = 1;
  }
}
if (isStopped()) process.exitCode = 1;
rmSync(scratch, { recursive: true, force: true });
