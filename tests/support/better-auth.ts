// Better Auth's adapter suite's database: the adapter its Vitest project names, opened empty, and `runMigrations`, which rebuilds Better Auth's tables from the SQL the /better-auth entry's migration writes.
import type { BetterAuthOptions } from "better-auth";
import { getAuthTables } from "better-auth/db";
import type { MigrationWriter } from "../../packages/arbor/src/integrations/better-auth/migration.ts";
import { betterAuthMigration } from "../../packages/arbor/src/integrations/better-auth/missing.ts";
import { Model } from "../../packages/arbor/src/index.ts";
import type { AnyDatabase } from "../../packages/arbor/src/database.ts";
import type { Driver } from "../../packages/arbor/src/driver.ts";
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
  /** The Database the adapter queries, on the connection `runMigrations` changes the tables on. */
  readonly db: AnyDatabase;
  /** Drops the tables an earlier call made, then makes the tables `options` describe. */
  runMigrations(options: BetterAuthOptions): Promise<void>;
}

/**
 * The Database the adapter queries, and how the tests' migrations send SQL. On a SQLite file, both
 * use one connection: SQLite 3.53 (Node 24.16) reads an `INSERT … RETURNING *` with a table's old
 * columns when another connection has made the table again. Elsewhere, the harness's own.
 */
function connected(harness: Harness): { db: AnyDatabase; send: (sql: string) => Promise<unknown> } {
  if (harness.adapter !== "sqlite" && harness.adapter !== "better-sqlite3") {
    return { db: harness.connect(), send: (sql) => harness.exec(sql) };
  }
  let driver: Driver | undefined;
  const db = harness.connect({ driver: (own) => (driver = own) });
  return { db, send: (sql) => driver!.send({ sql, params: [], model: Model }) };
}

/** Opens an empty database on the adapter the running project names. Dispose its harness when done. */
export async function openBetterAuthDatabase(): Promise<BetterAuthDatabase> {
  const adapter = providedAdapter();
  const harness = await openHarness({ schema: "empty" });
  const write = await writers[adapter]();
  const made: string[] = [];
  const { db, send } = connected(harness);
  return {
    adapter,
    harness,
    db,
    async runMigrations(options) {
      // The tables that reference others were made after them, so they go first.
      for (const table of made.toReversed()) {
        await send(`DROP TABLE IF EXISTS "${table}"`);
      }
      made.length = 0;
      const { sql, tables } = betterAuthMigration(
        { schema: getAuthTables(options), options },
        write,
      );
      for (const statement of sql.split(";\n").filter((each) => each.trim() !== "")) {
        await send(statement);
      }
      made.push(...tables);
    },
  };
}
