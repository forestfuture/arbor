// SQLite's part in the core's migration runner: node:sqlite on the file, each migration in `BEGIN IMMEDIATE` … `COMMIT` with its foreign keys checked at the end, and a `TEXT` version column.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { runMigrations, type MigrationFile, type MigrationTarget } from "@forestfuture/arbor/cli";
import { openFile, queryOn } from "./connection.ts";

/** Ends a transaction that failed; one SQLite already ended on its own has nothing to roll back. */
function rollBack(database: DatabaseSync): void {
  try {
    database.exec("ROLLBACK");
  } catch {
    // No transaction was open: node:sqlite before 22.16 can't say so up front.
  }
}

/** The file as the runner migrates it, through `database`, recording versions in `table`. */
function migrationTarget(database: DatabaseSync, table: string): MigrationTarget {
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
    // Foreign keys are checked at COMMIT, so a table can be rebuilt by create, copy, drop, rename.
    async transaction(body) {
      database.exec("BEGIN IMMEDIATE");
      try {
        database.exec("PRAGMA defer_foreign_keys = ON");
        await body();
        database.exec("COMMIT");
      } catch (error) {
        rollBack(database);
        throw error;
      }
    },
  };
}

/**
 * Applies the folder's pending migrations to the file at `path`, created with its folder when
 * it's missing, recording them in `table`. What it does goes to `say`; it resolves to the exit code.
 */
export async function migrateFile(
  { path, table }: { path: string; table: string },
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
    return await runMigrations(migrationTarget(database, table), files, say);
  } finally {
    database.close();
  }
}
