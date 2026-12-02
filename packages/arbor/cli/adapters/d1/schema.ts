// Reads a migrated D1's tables and columns, and the migrations it has applied.
import { generatedSchema, type SchemaResult } from "@forestfuture/arbor/cli";
import { checkedNames } from "./checks.ts";
import { convert, type Column } from "./conventions.ts";

/** A statement sent to the database with its bound values, and its rows. */
export type Query = (sql: string, ...values: unknown[]) => Promise<Record<string, unknown>[]>;

/** The part of a D1 binding the reader uses. */
export interface D1Reading {
  prepare(sql: string): {
    bind(...values: unknown[]): { all(): Promise<{ results: Record<string, unknown>[] }> };
  };
}

/** A D1 binding's statements, as the reader sends them. */
export function queryOn(binding: D1Reading): Query {
  return async (sql, ...values) =>
    (
      await binding
        .prepare(sql)
        .bind(...values)
        .all()
    ).results;
}

/** Each table's definition (`CREATE TABLE …`), by name. */
async function definitions(query: Query): Promise<Map<string, string>> {
  const rows = await query("SELECT name, sql FROM sqlite_master WHERE type = 'table'");
  return new Map(rows.map((row) => [String(row.name), String(row.sql)]));
}

/**
 * The tables a Model can be built on: not SQLite's, Cloudflare's or Wrangler's own, and not a
 * virtual table (full-text search, say) or the shadow tables SQLite keeps for one.
 */
function ownTables(all: Map<string, string>, migrationsTable: string): [string, string][] {
  const virtual = [...all]
    .filter(([, sql]) => /^CREATE\s+VIRTUAL\s+TABLE/i.test(sql))
    .map(([name]) => name);
  const isVirtualOrShadow = (name: string) =>
    virtual.some((table) => name === table || name.startsWith(`${table}_`));
  const isInternal = (name: string) =>
    name.startsWith("sqlite_") || name.startsWith("_cf_") || name === migrationsTable;
  return [...all].filter(([name]) => !isInternal(name) && !isVirtualOrShadow(name));
}

/** The columns `json_valid` checks in a table's definition: `CHECK (json_valid(settings))`. */
function jsonChecked(definition: string): Set<string> {
  const pattern = /json_valid\(\s*(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|(\w+))\s*\)/gi;
  return new Set([...definition.matchAll(pattern)].map((match) => match.slice(1).find(Boolean)!));
}

/** The declared type of each column a foreign key references, by the referencing column. */
async function referencedTypes(query: Query, table: string): Promise<Map<string, string>> {
  const keys = await query('SELECT "from", "table", "to" FROM pragma_foreign_key_list(?)', table);
  const types = new Map<string, string>();
  for (const key of keys) {
    const columns = await query("SELECT name, type, pk FROM pragma_table_info(?)", key.table);
    // A key that names no column points at the parent's primary key.
    const target = columns.find((column) =>
      key.to === null ? Number(column.pk) > 0 : column.name === key.to,
    );
    if (target !== undefined) types.set(String(key.from), String(target.type));
  }
  return types;
}

/** A table's columns, as the conventions read them. */
async function columnsOf(query: Query, table: string, definition: string): Promise<Column[]> {
  const json = jsonChecked(definition);
  const lists = checkedNames(definition);
  const referenced = await referencedTypes(query, table);
  const rows = await query(
    'SELECT name, type, "notnull", dflt_value, pk FROM pragma_table_info(?)',
    table,
  );
  return rows.map((row) => ({
    table,
    name: String(row.name),
    declaredType: String(row.type),
    notNull: Number(row.notnull) === 1,
    defaultValue: row.dflt_value === null ? null : String(row.dflt_value as string),
    primaryKey: Number(row.pk) > 0,
    jsonChecked: json.has(String(row.name)),
    referencedType: referenced.get(String(row.name)),
    restrictedTo: lists.get(String(row.name).toLowerCase()),
  }));
}

/** The migrations Wrangler's table records as applied, by file name, in the order applied. */
async function appliedIn(query: Query, migrationsTable: string): Promise<string[]> {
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
  query: Query,
  migrationsTable = "d1_migrations",
): Promise<SchemaResult> {
  const tables = [];
  for (const [name, definition] of ownTables(await definitions(query), migrationsTable)) {
    tables.push({ name, columns: await columnsOf(query, name, definition) });
  }
  const result = generatedSchema(tables, { convert, missingKey });
  return result.ok ? { ...result, applied: await appliedIn(query, migrationsTable) } : result;
}
