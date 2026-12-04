// What a project's local database lacks of Better Auth's tables, as `npx auth generate` finds it (#749): the tables it doesn't have, and the columns its tables don't, as the changes that add them, with a note for each column that can't be what Better Auth asks and each column whose type doesn't fit.
import type { AttributeType } from "@forestfuture/arbor";
import type { DBFieldAttribute } from "better-auth/db";
import { listed } from "./checks.ts";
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
import { fittingTypes, keyTypes, type ServedTable } from "./tables.ts";

/** One of the local database's tables, as the command's entry reads it. */
export interface LocalTable {
  /** Each column's attribute type, by the column's name. */
  columns: ReadonlyMap<string, AttributeType>;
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

/** The column a table's key is in: its Model's, or `id`. */
function keyColumnOf(served: ServedTable): string {
  return served.model.attributeDefinitions.get(served.attributeOf("id"))?.column ?? "id";
}

/** A note on a column of `table` whose type isn't one of `types`, which is left as it is. */
function misfitNote(
  table: string,
  column: string,
  type: AttributeType | undefined,
  types: readonly AttributeType[],
): string[] {
  if (type === undefined || types.includes(type)) return [];
  const fix = "change it in a migration of your own";
  return [`${table}.${column} is ${type}, where Better Auth needs ${listed(types)}; ${fix}`];
}

/**
 * The change that adds the columns a table the database has lacks, if it lacks any, and a note on
 * each column it has whose type doesn't fit, its key's included.
 */
function addition(owner: string, table: LocalTable, writing: Writing, found: Missing): void {
  const served = writing.tables(owner);
  const name = served.model.table;
  const key = keyColumnOf(served);
  found.notes.push(...misfitNote(name, key, table.columns.get(key), keyTypes(writing.options)));
  const columns: MigrationColumn[] = [];
  for (const [field, attributes] of Object.entries(served.fields)) {
    const column = columnOf(served, field, attributes);
    const type = table.columns.get(column);
    if (type === undefined) columns.push(added(field, owner, writing, found));
    const types = fittingTypes(attributes, writing.options);
    found.notes.push(...misfitNote(name, column, type, types));
  }
  if (columns.length === 0) return;
  found.changes.push({
    name: `AddColumnsTo${served.model.modelName}`,
    table: name,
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
