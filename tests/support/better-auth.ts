// Better Auth's adapter suite's database: the adapter its Vitest project names, opened empty, and `runMigrations`, which rebuilds Better Auth's tables from the SQL the /better-auth entry's migration writes.
import type { BetterAuthOptions } from "better-auth";
import { getAuthTables } from "better-auth/db";
import {
  betterAuthMigration,
  type MigrationWriter,
} from "../../packages/arbor/src/integrations/better-auth/migration.ts";
import { openHarness, providedAdapter, type AdapterName, type Harness } from "./harness.ts";

/** Each database's migration code, as its plugin for the command writes a migration's SQL. */
const writers: Record<AdapterName, () => Promise<MigrationWriter>> = {
  d1: sqlite,
  sqlite,
  "better-sqlite3": sqlite,
  pg: async () => {
    const { cli } = await import("../../packages/arbor/cli/adapters/postgresql/plugin.ts");
    return (change) => cli.migration(change);
  },
  mysql,
  mariadb: mysql,
};

async function sqlite(): Promise<MigrationWriter> {
  return (await import("../../packages/arbor/cli/sqlite/migration.ts")).sqliteMigration;
}

async function mysql(): Promise<MigrationWriter> {
  const { cli } = await import("../../packages/arbor/cli/adapters/mysql/plugin.ts");
  return (change) => cli.migration(change);
}

/** An empty database for Better Auth's suite, and the `runMigrations` that makes its tables. */
export interface BetterAuthDatabase {
  readonly adapter: AdapterName;
  readonly harness: Harness;
  /** Drops the tables an earlier call made, then makes the tables `options` describe. */
  runMigrations(options: BetterAuthOptions): Promise<void>;
}

/** Opens an empty database on the adapter the running project names. Dispose its harness when done. */
export async function openBetterAuthDatabase(): Promise<BetterAuthDatabase> {
  const adapter = providedAdapter();
  const harness = await openHarness({ schema: "empty" });
  const write = await writers[adapter]();
  const made: string[] = [];
  return {
    adapter,
    harness,
    async runMigrations(options) {
      // The tables that reference others were made after them, so they go first.
      for (const table of made.toReversed()) await harness.exec(`DROP TABLE IF EXISTS "${table}"`);
      made.length = 0;
      const { sql, tables } = betterAuthMigration(getAuthTables(options), options, write);
      for (const statement of sql.split(";\n").filter((each) => each.trim() !== "")) {
        await harness.exec(statement);
      }
      made.push(...tables);
    },
  };
}
