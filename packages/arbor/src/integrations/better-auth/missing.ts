// What a project's local database lacks of Better Auth's tables, as `npx auth generate` finds it (#749): the tables it doesn't have, and the columns its tables don't, as the changes that add them, with a note for each column that can't be what Better Auth asks.
import type { DBFieldAttribute } from "better-auth/db";
import {
  column,
  columnOf,
  creation,
  creationOrder,
  writingOf,
  type MigrationColumn,
  type MigrationTable,
  type Wanted,
  type Writing,
} from "./migration.ts";

/** One of the local database's tables, as the command's entry reads it. */
export interface LocalTable {
  /** Each column's attribute type, by the column's name. */
  columns: ReadonlyMap<string, string>;
}

/** The changes that make what the local database lacks, and the notes on them. */
export interface Missing {
  changes: MigrationTable[];
  notes: string[];
}

/** A field's default, when it's a value a column's `DEFAULT` can hold, not one made per row. */
function staticDefault({ defaultValue }: DBFieldAttribute): string | number | boolean | undefined {
  const kind = typeof defaultValue;
  return kind === "string" || kind === "number" || kind === "boolean"
    ? (defaultValue as string | number | boolean)
    : undefined;
}

/**
 * A field's column, added to a table that may have rows: a required one takes its static
 * default; without one, it can be null, which a note says.
 */
function added(key: string, owner: string, writing: Writing, found: Missing): MigrationColumn {
  const field = writing.schema[owner]!.fields[key]!;
  const wanted = column(key, field, owner, writing);
  if (!wanted.notNull) return wanted;
  const value = staticDefault(field);
  if (value !== undefined && wanted.type !== "references") return { ...wanted, default: value };
  const table = writing.tables(owner).model.table;
  found.notes.push(
    `${table}.${wanted.name} can be null, since rows already in ${table} have no value for it, though Better Auth requires one`,
  );
  return { ...wanted, notNull: false };
}

/** The change that adds the columns a table the database has lacks, if it lacks any. */
function addition(owner: string, table: LocalTable, writing: Writing, found: Missing): void {
  const served = writing.tables(owner);
  const { fields } = writing.schema[owner]!;
  const columns = Object.entries(fields)
    .filter(([key, field]) => !table.columns.has(columnOf(served, key, field)))
    .map(([key]) => added(key, owner, writing, found));
  if (columns.length === 0) return;
  found.changes.push({
    name: `AddColumnsTo${served.model.modelName}`,
    table: served.model.table,
    columns,
    keys: new Map(),
    indexes: [],
    options: { integerId: false, textId: false, timestamps: false },
  });
}

/**
 * What the local database's `tables` lack of Better Auth's: each table it doesn't have, in the
 * order they reference each other, and the columns of each it has; never a change to what's there.
 */
export function missingFrom(wanted: Wanted, tables: ReadonlyMap<string, LocalTable>): Missing {
  const writing = writingOf(wanted);
  const found: Missing = { changes: [], notes: [] };
  for (const key of creationOrder(wanted.schema)) {
    const table = tables.get(writing.tables(key).model.table);
    if (table === undefined) found.changes.push(creation(key, writing));
    else addition(key, table, writing, found);
  }
  return found;
}
