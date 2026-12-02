// The /sqlite adapter's plugin for the `arbor` command (#694), which the command imports itself.
import { dirname, join } from "node:path";
import { sqliteMigration, type CliAdapter } from "@forestfuture/arbor/cli";
import { readDatabases } from "./config.ts";
import { init } from "./init.ts";
import { migrate } from "./migrate.ts";
import { openDatabase } from "./open.ts";
import { readLocalSchema } from "./schema.ts";

/**
 * Why this Node can't run the plugin: no node:sqlite, unflagged from 22.13 and 23.4.
 * `getBuiltinModule` itself is there: the command checks for it before it loads a plugin.
 */
function unsupported(): string | undefined {
  if (process.getBuiltinModule("node:sqlite") !== undefined) return undefined;
  const node = process.versions.node;
  return `The SQLite adapter needs Node 22.13 or later (23.4 on Node 23), for node:sqlite (this is Node ${node})`;
}

/** /sqlite, as the command line sees it: `arbor.jsonc`'s databases, their files, and node:sqlite. */
export const cli: CliAdapter = {
  name: "sqlite",
  unsupported,
  init,
  databases: readDatabases,
  readSchema: readLocalSchema,
  migration: sqliteMigration,
  // node:sqlite is the factory's own default, so only better-sqlite3 is written.
  factorySettings: (entry): Record<string, string> =>
    entry["driver"] === "better-sqlite3" ? { driver: "better-sqlite3" } : {},
  remote: () => "SQLite has no remote database",
  // Ignored wherever node_modules is, with no line of its own in .gitignore.
  stateFolder: ({ configFile }) => join(dirname(configFile), "node_modules/.cache/arbor"),
  open: (_cwd, chosen) => openDatabase(chosen),
  migrate,
};
