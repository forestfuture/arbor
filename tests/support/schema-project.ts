// Throwaway D1 projects for the schema command's tests, and the command run on them once they're migrated, as `arbor migrate` leaves them.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runSchema } from "../../packages/arbor/cli/schema/command.ts";
import { withD1Config } from "./d1-config.ts";
import { migrateLocalD1 } from "./local-d1.ts";
import { scratchDirs, writeFiles } from "./scratch.ts";

export const noConfig =
  "No arbor.jsonc here, which names the project's databases and their adapter: run `npx arbor init` to write one";

/** The tables a Model test's project starts with: users and posts. */
const usersMigration = {
  "migrations/0001.sql":
    "CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL);" +
    "CREATE TABLE posts (id INTEGER PRIMARY KEY, title TEXT);",
};

/**
 * Throwaway projects, where their Models find this repo's library, removed when the test file
 * finishes. Call once at the top of the file.
 *
 * - `project(files)` writes these files, with an arbor.jsonc beside each Wrangler config naming
 *   its bindings on D1 (unless the files hold one).
 * - `withModels(models)` makes a project whose schema and base class were generated from
 *   `migrations` (users and posts, unless given), with these Model files added to src/models.
 */
export function schemaProjects() {
  const scratch = scratchDirs();
  const project = (files: Record<string, string>): string => {
    const dir = scratch("schema-");
    writeFiles(dir, withD1Config(files));
    return dir;
  };
  const withModels = async (
    models: Record<string, string>,
    migrations = usersMigration,
  ): Promise<string> => {
    const cwd = project({ "wrangler.jsonc": wranglerJsonc, ...migrations });
    await runMigrated(cwd);
    writeFiles(join(cwd, "src/models"), models);
    return cwd;
  };
  return { project, withModels };
}

/**
 * Runs the command, collecting what it prints, once the project's local D1s are migrated, as
 * `arbor migrate` leaves them; a project whose config can't be loaded is left as it is.
 */
export async function runMigrated(cwd: string, options: Parameters<typeof runSchema>[0] = {}) {
  await migrateLocalD1(cwd).catch(() => {});
  const output: string[] = [];
  const code = await runSchema({ cwd, ...options }, (line) => output.push(line));
  return { code, output: output.join("\n") };
}

/** Writes `sql` as the project's second migration. */
export function writeMigration(cwd: string, sql: string): void {
  writeFileSync(join(cwd, "migrations/0002.sql"), sql);
}

/** The schema.ts the command generated. */
export function generatedSchema(cwd: string): string {
  return readFileSync(join(cwd, "src/db/schema.ts"), "utf8");
}

/**
 * How watch tests poll. They write the migration on every poll, so a watcher that isn't watching
 * yet misses a write, not the test (#182). The interval is longer than the watcher's 50 ms wait,
 * so the writes don't keep putting off regenerating.
 */
export const watchPoll = { timeout: 30_000, interval: 250 };

export const wranglerJsonc = `{
  // A comment, as wrangler.jsonc allows.
  "name": "app",
  "d1_databases": [{ "binding": "DB", "database_name": "app-db", "database_id": "x" }],
}`;

/** A Model file's first line: the import of the base class the command writes. */
export const importBase = 'import { ApplicationRecord } from "./application-record";\n';
