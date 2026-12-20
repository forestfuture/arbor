// SQLite's part in the core's migration runner: node:sqlite on the file, each migration in `BEGIN IMMEDIATE` … `COMMIT` with foreign keys off and checked before it commits, and a `TEXT` version column.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import {
  runMigrations,
  type MigrationFile,
  type MigrationTarget,
  type RunMode,
} from "@forestfuture/arbor/cli";
import { openFile, queryOn } from "./connection.ts";

/** Ends a transaction that failed; one SQLite already ended on its own has nothing to roll back. */
function rollBack(database: DatabaseSync): void {
  if (database.isTransaction) database.exec("ROLLBACK");
}

/**
 * Throws when a row's foreign key points at nothing, naming the first: with the checks off, a
 * migration can rebuild a table others reference (create, copy, drop, rename), and this is how
 * one that leaves a key broken still fails.
 */
function checkForeignKeys(database: DatabaseSync): void {
  const [broken] = database.prepare("PRAGMA foreign_key_check").all();
  if (broken === undefined) return;
  const { table, rowid, parent } = broken;
  throw new Error(
    `FOREIGN KEY constraint failed: ${String(table)} row ${String(rowid)} references a missing ${String(parent)} row`,
  );
}

/** The file as the runner migrates it, through `database`, recording versions in `table`. */
export function migrationTarget(database: DatabaseSync, table: string): MigrationTarget {
  const query = queryOn(database);
  return {
    table,
    versionType: "TEXT",
    placeholder: "?",
    query: (sql, values = []) => query(sql, ...values),
    async exec(sql) {
      database.exec(sql);
    },
    columns: async (name) =>
      (await query("SELECT name FROM pragma_table_info(?)", name)).map((row) => String(row.name)),
    // IMMEDIATE takes the write lock first, so a second run waits for this one's migration to end.
    async transaction(body) {
      // Off only outside a transaction: inside one, SQLite ignores the setting.
      database.exec("PRAGMA foreign_keys = OFF");
      try {
        database.exec("BEGIN IMMEDIATE");
        await body();
        checkForeignKeys(database);
        database.exec("COMMIT");
      } catch (error) {
        rollBack(database);
        throw error;
      } finally {
        database.exec("PRAGMA foreign_keys = ON");
      }
    },
  };
}

/**
 * Applies the folder's pending migrations to the file at `path`, created with its folder when
 * it's missing, recording them in `table`; with `mode` "mark", only records them. What it does goes to `say`; it resolves to the exit code.
 */
export async function migrateFile(
  { path, table, mode }: { path: string; table: string; mode: RunMode },
  files: readonly MigrationFile[],
  say: (line: string) => void,
): Promise<number> {
  let database: DatabaseSync;
  try {
    mkdirSync(dirname(path), { recursive: true });
    database = openFile(path);
  } catch (error) {
    say(`Couldn't open ${path}: ${(error as Error).message}`);
    return 1;
  }
  try {
    return await runMigrations(migrationTarget(database, table), files, say, mode);
  } finally {
    database.close();
  }
}
