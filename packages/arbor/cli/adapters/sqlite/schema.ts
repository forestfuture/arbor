// Reads a migrated /sqlite database's tables and columns from the file its entry's `path` names, and the migrations it has applied.
import { existsSync } from "node:fs";
import {
  appliedFiles,
  recordRefusal,
  sqliteSchema,
  type ChosenDatabase,
  type SchemaResult,
  type SqliteQuery,
} from "@forestfuture/arbor/cli";
import { openFile, queryOn } from "./connection.ts";
import { databaseFile } from "./file.ts";

/** A read that failed, saying why. */
const failed = (error: string): SchemaResult => ({ ok: false, errors: [error] });

/** The error for a table without a primary key, saying what SQLite's keys look like. */
const missingKey = (name: string) =>
  `${name}: no primary key; Arbor needs one (id INTEGER PRIMARY KEY, or id TEXT PRIMARY KEY)`;

/** Versions in the order they're applied: as numbers, which text can hold past 2^53. */
function byNumber(a: string, b: string): number {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * The versions the runner's table records, in order; none when there's no table yet. Or why it
 * isn't a record of versions.
 */
async function appliedVersions(query: SqliteQuery, table: string): Promise<string[] | string> {
  const columns = await query("SELECT name FROM pragma_table_info(?)", table);
  if (columns.length === 0) return [];
  const refused = recordRefusal(
    table,
    columns.map((column) => String(column.name)),
  );
  if (refused !== undefined) return refused;
  const rows = await query(`SELECT version FROM "${table.replaceAll('"', '""')}"`);
  return rows.map((row) => String(row.version)).sort(byNumber);
}

/** A migrated database's tables, and the migrations it has applied, as their files. */
async function schemaOn(query: SqliteQuery, chosen: ChosenDatabase): Promise<SchemaResult> {
  const { migrationsTable } = chosen;
  const versions = await appliedVersions(query, migrationsTable);
  if (typeof versions === "string") return failed(versions);
  const applied = appliedFiles(versions, chosen.migrationsDir);
  if (typeof applied === "string") return failed(applied);
  return { ...(await sqliteSchema(query, { migrationsTable, missingKey })), applied };
}

/**
 * The tables of the file the chosen entry's `path` names, which `migrate` migrates, and the
 * migrations it has applied; or why they can't be read. A missing file is refused, not created.
 */
export async function readLocalSchema(_cwd: string, chosen: ChosenDatabase): Promise<SchemaResult> {
  const file = databaseFile(chosen);
  if (typeof file === "string") return failed(file);
  if (!existsSync(file.path)) {
    return failed(
      `${chosen.binding} has no database at ${file.shown}: run \`arbor migrate\` first`,
    );
  }
  let database;
  try {
    database = openFile(file.path);
    return await schemaOn(queryOn(database), chosen);
  } catch (error) {
    return failed(`Couldn't read ${file.shown}: ${(error as Error).message}`);
  } finally {
    database?.close();
  }
}
