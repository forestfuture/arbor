// Reads a migrated SQLite database's tables, columns and indexes with `PRAGMA`, by the conventions, for each SQLite adapter's plugin.
import type { TableIndex, TablesResult } from "../adapter.ts";
import { generatedSchema } from "../schema/tables.ts";
import { checkedNames, withoutComments } from "./checks.ts";
import { convert, nullableKeyNote, type Column } from "./conventions.ts";

/** A statement sent to the database with its bound values, and its rows. */
export type SqliteQuery = (sql: string, ...values: unknown[]) => Promise<Record<string, unknown>[]>;

/** What an adapter's plugin adds to reading a SQLite database's schema. */
export interface SqliteSchemaOptions {
  /** The record of applied migrations, left out. */
  migrationsTable: string;
  /** The adapter's own tables, left out as SQLite's are; none when it has none. */
  isInternal?: (table: string) => boolean;
  /** The error for a table without a primary key, saying what keys the adapter takes. */
  missingKey: (table: string) => string;
}

/** Each table's definition (`CREATE TABLE …`), by name. */
async function definitions(query: SqliteQuery): Promise<Map<string, string>> {
  const rows = await query("SELECT name, sql FROM sqlite_master WHERE type = 'table'");
  return new Map(rows.map((row) => [String(row.name), String(row.sql)]));
}

/**
 * The tables a Model can be built on: not SQLite's, the adapter's or the migrations' record, and
 * not a virtual table (full-text search, say) or the shadow tables SQLite keeps for one.
 */
function ownTables(
  all: Map<string, string>,
  { migrationsTable, isInternal }: SqliteSchemaOptions,
): [string, string][] {
  const virtual = [...all]
    .filter(([, sql]) => /^CREATE\s+VIRTUAL\s+TABLE/i.test(sql))
    .map(([name]) => name);
  const isVirtualOrShadow = (name: string) =>
    virtual.some((table) => name === table || name.startsWith(`${table}_`));
  const isLeftOut = (name: string) =>
    name.startsWith("sqlite_") || name === migrationsTable || isInternal?.(name) === true;
  return [...all].filter(([name]) => !isLeftOut(name) && !isVirtualOrShadow(name));
}

/**
 * The columns `json_valid` checks in a table's definition, `CHECK (json_valid(settings))`, but
 * not in a comment, which SQLite keeps in it (#389).
 */
function jsonChecked(definition: string): Set<string> {
  const pattern = /json_valid\(\s*(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|(\w+))\s*\)/gi;
  return new Set(
    [...withoutComments(definition).matchAll(pattern)].map((match) =>
      match.slice(1).find(Boolean)!,
    ),
  );
}

/** The declared type of each column a foreign key references, by the referencing column. */
async function referencedTypes(query: SqliteQuery, table: string): Promise<Map<string, string>> {
  const keys = await query(
    'SELECT seq, "from", "table", "to" FROM pragma_foreign_key_list(?)',
    table,
  );
  const types = new Map<string, string>();
  for (const key of keys) {
    const columns = await query("SELECT name, type, pk FROM pragma_table_info(?)", key.table);
    // A key that names no column points at the parent's primary key, column by column.
    const target = columns.find((column) =>
      key.to === null ? Number(column.pk) === Number(key.seq) + 1 : column.name === key.to,
    );
    if (target !== undefined) types.set(String(key.from), String(target.type));
  }
  return types;
}

/** A table's columns, as the conventions read them. */
async function columnsOf(query: SqliteQuery, table: string, definition: string): Promise<Column[]> {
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
    keyPosition: Number(row.pk) || null,
    jsonChecked: json.has(String(row.name)),
    referencedType: referenced.get(String(row.name)),
    restrictedTo: lists.get(String(row.name).toLowerCase()),
  }));
}

/**
 * A table's indexes, by name: each one's columns in order, and whether it's unique (#749). Not its
 * key's, a partial one's, or one on an expression, which don't cover a column's every value.
 */
async function indexesOf(query: SqliteQuery, table: string): Promise<TableIndex[]> {
  const list = await query(
    'SELECT name, "unique", origin, partial FROM pragma_index_list(?) ORDER BY name',
    table,
  );
  const indexes: TableIndex[] = [];
  for (const index of list.filter((each) => each.origin !== "pk" && Number(each.partial) === 0)) {
    const columns = await query("SELECT name FROM pragma_index_info(?) ORDER BY seqno", index.name);
    if (columns.some((column) => column.name === null)) continue;
    const names = columns.map((column) => String(column.name));
    indexes.push({ name: String(index.name), columns: names, unique: Number(index.unique) === 1 });
  }
  return indexes;
}

/**
 * A migrated SQLite database's tables, by Arbor's conventions (#66), read column by column, with
 * their indexes.
 * Tables are in alphabetical order and columns in the table's order, so the result only changes
 * with the schema. SQLite's own tables, the adapter's, the migrations' record and views are left
 * out.
 */
export async function sqliteSchema(
  query: SqliteQuery,
  options: SqliteSchemaOptions,
): Promise<TablesResult> {
  const tables = [];
  for (const [name, definition] of ownTables(await definitions(query), options)) {
    const columns = await columnsOf(query, name, definition);
    tables.push({ name, columns, indexes: await indexesOf(query, name) });
  }
  return generatedSchema(tables, {
    convert,
    missingKey: options.missingKey,
    compositeKeyNote: nullableKeyNote,
  });
}
