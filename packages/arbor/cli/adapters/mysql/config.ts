// Reads a project's /mysql databases from its `arbor.jsonc`: each one's binding, migrations folder and connection strings.
import { basename } from "node:path";
import type { ConfigResult, DatabaseConfig, ProjectDatabases } from "@forestfuture/arbor/cli";

/** The settings a database's entry may have, each a string. */
const stringSettings = ["migrationsDir", "url", "remoteUrl"] as const;

/** Why a database's entry won't do, if it won't. */
function entryError(binding: string, entry: Record<string, unknown>): string | undefined {
  const wrong = stringSettings.find((key) => key in entry && typeof entry[key] !== "string");
  return wrong === undefined ? undefined : `databases.${binding}.${wrong} isn't a string`;
}

/** An entry as a database: its binding and its migrations' folder. */
function databaseOf(binding: string, entry: Record<string, unknown>): DatabaseConfig {
  const migrationsDir =
    typeof entry.migrationsDir === "string" ? entry.migrationsDir : "migrations";
  return { binding, migrationsDir, entry };
}

/**
 * The /mysql databases a project's `arbor.jsonc` declares, by binding:
 * `{ "databases": { "DATABASE_URL": { "adapter": "mysql", "url": "mysql://root@localhost:3306/shop_development" } } }`.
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
