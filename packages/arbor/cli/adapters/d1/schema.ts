// Reads a migrated D1's tables and columns, and the migrations it has applied.
import { sqliteSchema, type SchemaResult, type SqliteQuery } from "@forestfuture/arbor/cli";
import { wranglerMigrationsTable } from "./wrangler.ts";

/** The part of a D1 binding the reader uses. */
export interface D1Reading {
  prepare(sql: string): {
    bind(...values: unknown[]): { all(): Promise<{ results: Record<string, unknown>[] }> };
  };
}

/** A D1 binding's statements, as the reader sends them. */
export function queryOn(binding: D1Reading): SqliteQuery {
  return async (sql, ...values) =>
    (
      await binding
        .prepare(sql)
        .bind(...values)
        .all()
    ).results;
}

/** The migrations Wrangler's table records as applied, by file name, in the order applied. */
async function appliedIn(query: SqliteQuery, migrationsTable: string): Promise<string[]> {
  const found = await query(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
    migrationsTable,
  );
  if (found.length === 0) return [];
  const quoted = `"${migrationsTable.replaceAll('"', '""')}"`;
  const rows = await query(`SELECT name FROM ${quoted} ORDER BY id`);
  return rows.map((row) => String(row.name));
}

/** The error for a table without a primary key, saying what D1 takes. */
const missingKey = (name: string) =>
  `${name}: no primary key; Arbor needs one (id INTEGER PRIMARY KEY, or id TEXT PRIMARY KEY)`;

/**
 * A migrated D1's tables, by Arbor's conventions (#66), read column by column, and the
 * migrations it has applied. Tables are in alphabetical order and columns in the table's order,
 * so the result only changes with the schema. SQLite's, Cloudflare's and Wrangler's own
 * tables, and views, are left out.
 */
export async function schemaOn(
  query: SqliteQuery,
  migrationsTable = wranglerMigrationsTable,
): Promise<SchemaResult> {
  const isInternal = (name: string) => name.startsWith("_cf_");
  const result = await sqliteSchema(query, { migrationsTable, isInternal, missingKey });
  return { ...result, applied: await appliedIn(query, migrationsTable) };
}
