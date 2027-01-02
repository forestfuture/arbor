// Reads tables, their columns and their indexes from Postgres's catalog, in the current schema; and a table's column names, found as a statement naming it finds it.
import type { TableIndex } from "@forestfuture/arbor/cli";
import { checkedNames, type CheckConstraint } from "./checks.ts";

/** Sends one statement and returns its rows. */
export type Query = (sql: string) => Promise<Record<string, unknown>[]>;

/** A name as a SQL string literal: `it's` → `'it''s'`. */
export const literal = (name: string) => `'${name.replaceAll("'", "''")}'`;

/**
 * The names of a table's columns, in order, with the table found as a statement naming it finds
 * it: along the search path. None when there's no such table.
 */
export async function columnNames(query: Query, table: string): Promise<string[]> {
  const rows = await query(
    `SELECT attname FROM pg_attribute WHERE attrelid = to_regclass(quote_ident(${literal(table)})) AND attnum > 0 AND NOT attisdropped ORDER BY attnum`,
  );
  return rows.map((row) => String(row.attname));
}

/** One column as the catalog describes it. */
export interface Column {
  table: string;
  name: string;
  /** Its type as Postgres writes it: `character varying(40)`, `text[]`, `mood`. */
  declared: string;
  /** Its base type's name (a domain's underlying type): `varchar`, `_text`, `mood`. */
  base: string;
  /** Its base type's kind: `b` for a base type, `e` for an enum. */
  kind: string;
  /** Its base type's category: `A` for an array. */
  category: string;
  /**
   * The names the database restricts it to (#64): an enum type's labels, in their order, or the
   * list one `CHECK (… IN …)` gives it; undefined for any other column.
   */
  restrictedTo?: string[];
  notNull: boolean;
  /** A `numeric`'s digits in all, from its type modifier, or its domain's; null without one (#398). */
  precision: number | null;
  /** A `numeric`'s digits after the point, read as its precision is; null without one (#398). */
  scale: number | null;
  /** Its default as Postgres writes it back: `'it''s'::text`, `now()`. */
  defaultValue: string | null;
  /** Its place in the primary key, from 1, as the key lists its columns; null outside it. */
  keyPosition: number | null;
}

/** The current schema's own tables: ordinary and partitioned ones, not a partition or a view. */
const ownTables = `c.relnamespace = current_schema()::regnamespace
  AND c.relkind IN ('r', 'p') AND NOT c.relispartition`;

/** A numeric's precision or scale, read from its type modifier, or NULL for a numeric without one. */
function numericDigits(name: string, fromTypmod: string): string {
  return `CASE WHEN b.typname = 'numeric' AND m.typmod >= 4 THEN ${fromTypmod} END AS "${name}"`;
}

const columnsQuery = `
SELECT c.relname AS "table", a.attname AS "name",
  format_type(a.atttypid, a.atttypmod) AS "declared",
  b.typname AS "base", b.typtype AS "kind", b.typcategory AS "category",
  (SELECT array_agg(e.enumlabel::text ORDER BY e.enumsortorder) FROM pg_enum e
    WHERE e.enumtypid = b.oid) AS "restrictedTo",
  ${numericDigits("precision", "((m.typmod - 4) >> 16) & 65535")},
  ${numericDigits("scale", "(m.typmod - 4) & 65535")},
  a.attnotnull AS "notNull", pg_get_expr(d.adbin, d.adrelid) AS "defaultValue",
  array_position(k.conkey, a.attnum) AS "keyPosition"
FROM pg_class c
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
JOIN pg_type t ON t.oid = a.atttypid
JOIN pg_type b ON b.oid = CASE WHEN t.typtype = 'd' THEN t.typbasetype ELSE t.oid END
-- A numeric's precision and scale are in its type modifier: the column's, or a domain's.
CROSS JOIN LATERAL (SELECT CASE WHEN a.atttypmod >= 0 THEN a.atttypmod ELSE t.typtypmod END AS typmod) m
LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
LEFT JOIN pg_constraint k ON k.conrelid = c.oid AND k.contype = 'p'
WHERE ${ownTables}
ORDER BY c.relname, a.attnum`;

/** Each CHECK constraint of the current schema's tables: its table, its columns, its definition. */
const checksQuery = `
SELECT c.relname AS "table", pg_get_constraintdef(k.oid) AS "definition",
  ARRAY(SELECT a.attname::text FROM pg_attribute a
    WHERE a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)) AS "columns"
FROM pg_constraint k
JOIN pg_class c ON c.oid = k.conrelid
WHERE k.contype = 'c' AND ${ownTables}`;

/** Each table's CHECK constraints, by table. */
async function checksByTable(query: Query): Promise<Map<string, CheckConstraint[]>> {
  const byTable = new Map<string, CheckConstraint[]>();
  for (const row of await query(checksQuery)) {
    const checks = byTable.get(String(row.table)) ?? [];
    checks.push(row as unknown as CheckConstraint);
    byTable.set(String(row.table), checks);
  }
  return byTable;
}

/** Every column of the current schema's tables, by table, in column order. */
export async function columnsByTable(query: Query): Promise<Map<string, Column[]>> {
  const byTable = new Map<string, Column[]>();
  const checks = await checksByTable(query);
  const listsByTable = new Map(
    [...checks].map(([table, constraints]) => [table, checkedNames(constraints)]),
  );
  for (const row of await query(columnsQuery)) {
    const column = row as unknown as Column;
    // The catalog reads no labels as null.
    column.restrictedTo =
      column.restrictedTo ?? listsByTable.get(column.table)?.get(column.name) ?? undefined;
    const columns = byTable.get(column.table) ?? [];
    columns.push(column);
    byTable.set(column.table, columns);
  }
  return byTable;
}

/**
 * Each index of the current schema's tables (#749): its columns, in order and without the ones
 * it only includes, and whether it's unique. Not a key's, a partial one's, or one on an expression.
 */
const indexesQuery = `
SELECT c.relname AS "table", i.relname AS "name", x.indisunique AS "unique",
  ARRAY(SELECT a.attname::text FROM unnest(x.indkey::int2[]) WITH ORDINALITY AS k(attnum, n)
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
    WHERE k.n <= x.indnkeyatts ORDER BY k.n) AS "columns"
FROM pg_index x
JOIN pg_class c ON c.oid = x.indrelid
JOIN pg_class i ON i.oid = x.indexrelid
WHERE ${ownTables} AND NOT x.indisprimary AND x.indpred IS NULL AND x.indexprs IS NULL
ORDER BY c.relname, i.relname COLLATE "C"`;

/** Each table's indexes, by table, by their names. */
export async function indexesByTable(query: Query): Promise<Map<string, TableIndex[]>> {
  const byTable = new Map<string, TableIndex[]>();
  for (const row of await query(indexesQuery)) {
    const indexes = byTable.get(String(row.table)) ?? [];
    const columns = (row.columns as unknown[]).map(String);
    indexes.push({ name: String(row.name), columns, unique: row.unique === true });
    byTable.set(String(row.table), indexes);
  }
  return byTable;
}
