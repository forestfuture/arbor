// The D1 contenders, each its own Worker in Miniflare, bundled by Wrangler as a deploy would, on one local D1 database they share.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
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

/** The Worker in `folder` as Wrangler deploys it: its modules, by name, without uploading them. */
function bundled(folder: URL) {
  const out = mkdtempSync(join(tmpdir(), "arbor-bench-worker-"));
  try {
    execFileSync(wrangler, ["deploy", "--dry-run", "--outdir", out], {
      cwd: fileURLToPath(folder),
      stdio: ["ignore", "ignore", "inherit"],
      env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" },
    });
    const modules = readdirSync(out)
      .filter((file) => /\.(?:js|wasm)$/.test(file))
      .map((file) => {
        const contents = readFileSync(join(out, file));
        const module = file.endsWith(".wasm")
          ? { type: "wasm" as const, contents }
          : { type: "esm" as const, contents: contents.toString("utf8") };
        return [file, module] as const;
      });
    return { mainModule: "contender.js", modulesRoot: out, modules: Object.fromEntries(modules) };
  } finally {
    rmSync(out, { recursive: true, force: true });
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

export interface D1Workers {
  contenders: readonly D1Checked[];
  database: CheckedDatabase;
  dispose(): Promise<void>;
}

/** A contender to check, and the round trips it made for each operation it was last checked on. */
interface D1Checked extends CheckedContender {
  roundTrips: ReadonlyMap<OperationName, number>;
}

/** Starts the Workers in `folders`, by name, on a new database seeded with `size`'s rows. */
export async function startWorkers(
  size: DataSize,
  folders: ReadonlyMap<string, URL> = d1Contenders,
): Promise<D1Workers> {
  const names = [...folders.keys()];
  const miniflare = new Miniflare({
    enableDevRegistry: false,
    telemetry: { enabled: false },
    workers: [...folders].map(([name, folder]) => ({
      config: {
        name,
        compatibilityDate: "2026-12-01",
        compatibilityFlags: ["nodejs_compat"],
        manifest: bundled(folder),
        env: { DB: { type: "d1", id: "arbor-bench" } },
      },
    })),
  });
  const dispose = () => miniflare.dispose();
  try {
    const db = await miniflare.getD1Database("DB", names[0]!);
    const seed = withSizes(read("seed-d1.sql"), size);
    for (const sql of [read("migrations-d1/0001_create_tables.sql"), seed]) {
      await db.batch(statementsOf(sql).map((statement) => db.prepare(statement)));
    }
    return {
      contenders: names.map((name) => checkedWorker(name, miniflare)),
      database: {
        // Its keys aren't AUTOINCREMENT, so the next author gets the first deleted one's key again.
        restore: async () => {
          await db.prepare("DELETE FROM authors WHERE id > ?").bind(size.authors).run();
        },
        addedAuthors: async () => {
          const { results } = await db
            .prepare("SELECT * FROM authors WHERE id > ? ORDER BY id")
            .bind(size.authors)
            .all<{ created_at: string }>();
          // As a moment: Prisma writes the same time with +00:00 where the others write Z.
          return results.map((row) => ({ ...row, created_at: new Date(row.created_at) }));
        },
      },
      dispose,
    };
  } catch (error) {
    await dispose();
    throw error;
  }
}

function checkedWorker(name: string, miniflare: Miniflare): D1Checked {
  const roundTrips = new Map<OperationName, number>();
  return {
    name,
    roundTrips,
    hasOperation: (operation) => operation !== "create" || name === "arbor",
    async check(operation: OperationName, input: Inputs[OperationName]) {
      const worker = await miniflare.getWorker(name);
      const request: CheckRequest = { operation, input };
      const response = await worker.fetch("http://benchmark/", {
        method: "POST",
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
      return answer;
    },
  };
}
