// The D1 contenders, each its own Worker in Miniflare, bundled by Wrangler as a deploy would, on one local D1 database they share.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Miniflare } from "miniflare";
import { parseJsonc } from "../../../../packages/arbor/cli/project/config-file.ts";
import {
  startWorkers as startMiniflareWorkers,
  type TestWorker,
} from "../../../../tests/support/miniflare.ts";
import type { CheckedContender, CheckedDatabase } from "../check.ts";
import { type DataSize, withSizes } from "../data-size.ts";
import type { Inputs, OperationName } from "../operations.ts";
import type { CheckAnswer, CheckRequest } from "./messages.ts";

/** Each contender's name in the results, and its folder. The raw binding comes first: the others are checked against it. */
export const d1Contenders: ReadonlyMap<string, URL> = new Map(
  Object.entries({ d1: "raw", arbor: "arbor", drizzle: "drizzle", "prisma-7": "prisma-7" }).map(
    ([name, folder]) => [name, new URL(`../../contenders/d1/${folder}/`, import.meta.url)],
  ),
);

const wrangler = fileURLToPath(new URL("../../../../node_modules/.bin/wrangler", import.meta.url));

/** What a contender's wrangler.jsonc says of how its Worker runs. */
export interface WranglerConfig {
  compatibility_date: string;
  compatibility_flags?: string[];
}

export const wranglerConfig = (folder: URL) =>
  parseJsonc(readFileSync(new URL("wrangler.jsonc", folder), "utf8")) as WranglerConfig;

/** The Worker in `folder` as Wrangler deploys it, bundled into `out` without uploading it, with its own compatibility settings. */
function bundled(folder: URL, out: string): TestWorker {
  execFileSync(wrangler, ["deploy", "--dry-run", "--outdir", out], {
    cwd: fileURLToPath(folder),
    stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" },
  });
  const config = wranglerConfig(folder);
  return {
    main: join(out, "contender.js"),
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags ?? [],
    d1: { DB: "arbor-bench" },
  };
}

/** Every Worker in `folders` running in one Miniflare, on the one database. */
function started(folders: ReadonlyMap<string, URL>, vars: Record<string, string>): Miniflare {
  const scratch = mkdtempSync(join(tmpdir(), "arbor-bench-workers-"));
  try {
    const workers = [...folders].map(([name, folder]) => [
      name,
      { ...bundled(folder, join(scratch, name)), vars },
    ]);
    return startMiniflareWorkers(Object.fromEntries(workers) as Record<string, TestWorker>);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const read = (path: string) =>
  readFileSync(new URL(`../../database/${path}`, import.meta.url), "utf8");

/** Each of `sql`'s statements, which end their lines with `;` and hold no other. */
const statementsOf = (sql: string) =>
  sql
    .replaceAll(/^--.*$/gm, "")
    .split(/;\s*$/m)
    .filter((each) => each.trim() !== "");

/** The statements that make the tables and fill them with `size`'s rows. */
export const setUpStatements = (size: DataSize): string[] => [
  ...statementsOf(read("migrations-d1/0001_create_tables.sql")),
  ...statementsOf(withSizes(read("seed-d1.sql"), size)),
];

export interface D1Workers {
  contenders: readonly D1Checked[];
  database: CheckedDatabase;
  /** How many rows filling the database wrote, its indexes included. */
  rowsWritten: number;
  /** How many it read. */
  rowsRead: number;
  /** Sends a contender's Worker a request of its own. */
  send(
    name: string,
    body: object,
    headers?: Record<string, string>,
  ): Promise<Pick<Response, "status" | "text" | "json">>;
  dispose(): Promise<void>;
}

/** A contender to check, with the round trips it made and the rows D1 read for each operation it was last checked on. */
interface D1Checked extends CheckedContender {
  roundTrips: ReadonlyMap<OperationName, number>;
  rowsRead: ReadonlyMap<OperationName, number>;
}

/** Starts the Workers in `folders`, by name, on a new database seeded with `size`'s rows. Each one's env holds `vars`, and the harness's own requests carry `headers`. */
export async function startWorkers(
  size: DataSize,
  folders: ReadonlyMap<string, URL> = d1Contenders,
  vars: Record<string, string> = {},
  headers: Record<string, string> = {},
): Promise<D1Workers> {
  const names = [...folders.keys()];
  const miniflare = started(folders, vars);
  const dispose = () => miniflare.dispose();
  try {
    const db = await miniflare.getD1Database("DB", names[0]!);
    const made = await db.batch(setUpStatements(size).map((statement) => db.prepare(statement)));
    return {
      contenders: await Promise.all(names.map((name) => checkedWorker(name, miniflare, headers))),
      database: {
        // Its keys aren't AUTOINCREMENT, so the next author gets the first deleted one's key again.
        restore: async () => {
          await db.prepare("DELETE FROM authors WHERE id > ?").bind(size.authors).run();
        },
        addedAuthors: async () => {
          const { results } = await db
            .prepare("SELECT * FROM authors WHERE id > ? ORDER BY id")
            .bind(size.authors)
            .all<{ created_at: unknown }>();
          return results.map((row) => ({ ...row, created_at: storedMoment(row.created_at) }));
        },
      },
      send: async (name, body, own = {}) => {
        const worker = await miniflare.getWorker(name);
        return worker.fetch("http://benchmark/", {
          method: "POST",
          headers: own,
          body: JSON.stringify(body),
        });
      },
      rowsWritten: made.reduce((total, { meta }) => total + meta.rows_written, 0),
      rowsRead: made.reduce((total, { meta }) => total + meta.rows_read, 0),
      dispose,
    };
  } catch (error) {
    await dispose();
    throw error;
  }
}

/** The moment ISO text names: Prisma writes +00:00 where the others write Z. Anything else is left as it is, so it differs. */
function storedMoment(stored: unknown): unknown {
  const isIsoText =
    typeof stored === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}(?:Z|\+00:00)$/.test(stored);
  return isIsoText ? new Date(stored) : stored;
}

async function checkedWorker(
  name: string,
  miniflare: Miniflare,
  headers: Record<string, string>,
): Promise<D1Checked> {
  const worker = await miniflare.getWorker(name);
  const asked = await worker.fetch("http://benchmark/", { headers });
  if (!asked.ok) throw new Error(`${name}: ${await asked.text()}`);
  const performs = (await asked.json()) as OperationName[];
  const roundTrips = new Map<OperationName, number>();
  const rowsRead = new Map<OperationName, number>();
  return {
    name,
    roundTrips,
    rowsRead,
    hasOperation: (operation) => performs.includes(operation),
    async check(operation: OperationName, input: Inputs[OperationName]) {
      const request: CheckRequest = { ask: "check", operation, input };
      const response = await worker.fetch("http://benchmark/", {
        method: "POST",
        headers,
        body: JSON.stringify(request),
      });
      if (!response.ok) throw new Error(`${name}, ${operation}: ${await response.text()}`);
      const answer = (await response.json()) as CheckAnswer;
      if (answer.roundTrips !== answer.expectedRoundTrips) {
        throw new Error(
          `${name}'s ${operation} made ${answer.roundTrips} round trips, not the ${answer.expectedRoundTrips} its contender.ts says`,
        );
      }
      roundTrips.set(operation, answer.roundTrips);
      rowsRead.set(operation, answer.rowsRead);
      return answer;
    },
  };
}
