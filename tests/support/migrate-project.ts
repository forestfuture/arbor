// Throwaway Worker projects for the migrate command's tests, and the command run on them as from a pipe or a terminal.
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { cli } from "../../packages/arbor/cli/adapters/d1/plugin.ts";
import { runMigrate } from "../../packages/arbor/cli/migrate/command.ts";
import { withD1Config } from "./d1-config.ts";
import type { TestDatabase } from "./d1.ts";
import { scratchDirs, writeFiles } from "./scratch.ts";

/** The D1 database each project has, as its Wrangler config declares it. */
export const shopDb = { binding: "DB", database_name: "shop", database_id: "local-shop" };

/**
 * Makes Worker projects in the repo (they find this repo's wrangler), each with one migration and
 * these settings in its database's Wrangler entry, removed when the test file finishes. Call once
 * at the top of the file.
 */
export function migrateProjects(): (entry?: Record<string, unknown>) => string {
  const scratch = scratchDirs();
  return (entry = {}) => {
    const cwd = scratch("migrate-");
    const database = { ...shopDb, ...entry };
    writeFiles(
      cwd,
      withD1Config({
        "wrangler.jsonc": JSON.stringify({ d1_databases: [database] }),
        "migrations/0001_create_users.sql":
          "CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL);\n",
      }),
    );
    return cwd;
  };
}

/** Runs `migrate` with these options, as from a pipe unless `terminal`; its code and its output. */
export async function migrated(cwd: string, options: object = {}, typed?: string) {
  const input = new PassThrough();
  const output = new PassThrough();
  let printed = "";
  output.on("data", (chunk: Buffer) => (printed += chunk.toString()));
  const lines: string[] = [];
  const io = { input, output, terminal: typed !== undefined };
  const running = runMigrate({ cwd, ...options }, (line) => lines.push(line), io);
  if (typed !== undefined) input.write(`${typed}\n`);
  const code = await running;
  return { code, printed, lines };
}

/** Which of the tables the tests' migrations make (users, entries) the local database `entry` has. */
export async function tablesIn(cwd: string, entry: { binding: string }, folder: string) {
  const chosen = {
    binding: entry.binding,
    entry,
    configFile: join(cwd, "wrangler.jsonc"),
    migrationsDir: join(cwd, folder),
    migrationsTable: "d1_migrations",
  };
  const opened = await cli.open(cwd, chosen, { remote: false, sandbox: false });
  if (typeof opened === "string") throw new Error(opened);
  try {
    const { results } = await (opened.binding as TestDatabase)
      .prepare("SELECT name FROM sqlite_master WHERE name IN ('users', 'entries')")
      .all<{ name: string }>();
    return results.map((row) => row.name);
  } finally {
    await opened.dispose();
  }
}
