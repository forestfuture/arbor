// The /sqlite adapter's plugin for the `arbor` command (#694), which the command imports itself.
import { dirname, join } from "node:path";
import { sqliteMigration, type CliAdapter } from "@forestfuture/arbor/cli";
import { readDatabases } from "./config.ts";
import { init } from "./init.ts";
import { migrate } from "./migrate.ts";
import { openDatabase, openSandbox } from "./open.ts";
import { readLocalSchema } from "./schema.ts";

/**
 * The oldest minor of each Node major the plugin runs on, newer majors all running it, as the
 * /sqlite entry's own check has them: before them, node:sqlite cuts a text value at its first NUL
 * when it reads it (#695).
 */
const oldestNode = new Map([
  [24, 16],
  [26, 1],
]);
const newestRefusedNode = 26;

/** Whether node:sqlite on Node `version` reads every text value whole. */
function isSupportedNode(version: string): boolean {
  const [major = 0, minor = 0] = version.split(".").map(Number);
  if (major > newestRefusedNode) return true;
  const oldest = oldestNode.get(major);
  return oldest !== undefined && minor >= oldest;
}

/**
 * Why this Node can't run the plugin: no node:sqlite, or one that reads text short.
 * `getBuiltinModule` itself is there: the command checks for it before it loads a plugin.
 */
function unsupported(): string | undefined {
  const node = process.versions.node;
  const hasSqlite = process.getBuiltinModule("node:sqlite") !== undefined;
  if (hasSqlite && (process.versions["bun"] !== undefined || isSupportedNode(node))) {
    return undefined;
  }
  return `The SQLite adapter needs Node 24.16 or later (26.1 on Node 26), for node:sqlite (this is Node ${node})`;
}

/** /sqlite, as the command line sees it: `arbor.jsonc`'s databases, their files, and node:sqlite. */
export const cli: CliAdapter = {
  name: "sqlite",
  readsDatetimeStorage: true,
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
  open: (_cwd, chosen, { sandbox }) => (sandbox ? openSandbox(chosen) : openDatabase(chosen)),
  migrate,
};
