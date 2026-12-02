// Reads a project's /sqlite databases from its `arbor.jsonc`: each one's binding, migrations folder, file and driver.
import { basename } from "node:path";
import type { ConfigResult, DatabaseConfig, ProjectDatabases } from "@forestfuture/arbor/cli";

/** The settings a database's entry may have, each a string. */
const stringSettings = ["migrationsDir", "path", "driver"] as const;

/** The drivers an entry's `driver` names: node:sqlite, the default, or better-sqlite3. */
export const drivers = ["node:sqlite", "better-sqlite3"] as const;

/** Why a database's entry won't do, if it won't. */
function entryError(binding: string, entry: Record<string, unknown>): string | undefined {
  const wrong = stringSettings.find((key) => key in entry && typeof entry[key] !== "string");
  if (wrong !== undefined) return `databases.${binding}.${wrong} isn't a string`;
  const { driver } = entry;
  if (driver === undefined || (drivers as readonly unknown[]).includes(driver)) return undefined;
  const named = drivers.map((each) => JSON.stringify(each)).join(" or ");
  return `databases.${binding}.driver is ${JSON.stringify(driver)}, which isn't ${named}`;
}

/** An entry as a database: its binding and its migrations' folder. */
function databaseOf(binding: string, entry: Record<string, unknown>): DatabaseConfig {
  const migrationsDir =
    typeof entry.migrationsDir === "string" ? entry.migrationsDir : "migrations";
  return { binding, migrationsDir, entry };
}

/**
 * The /sqlite databases a project's `arbor.jsonc` declares, by binding:
 * `{ "databases": { "DATABASE_URL": { "adapter": "sqlite", "path": "storage/development.sqlite3" } } }`.
 */
export function readDatabases(project: ProjectDatabases): ConfigResult {
  const entries = Object.entries(project.databases);
  for (const [binding, entry] of entries) {
    const error = entryError(binding, entry);
    if (error !== undefined) return { ok: false, error: `${basename(project.file)}: ${error}` };
  }
  return {
    ok: true,
    file: project.file,
    dir: project.dir,
    databases: entries.map(([binding, entry]) => databaseOf(binding, entry)),
  };
}
