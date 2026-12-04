// What a database lacks of Better Auth's tables (#749): the tables it doesn't have, and the columns and indexes its tables don't, as the changes that add them, with a note for each column that can't be what Better Auth asks and each column whose type doesn't fit; and the migration's SQL, which `npx auth generate` writes and the adapter's tests apply to an empty database (#747).
import type { AttributeType } from "@forestfuture/arbor";
import type { DBFieldAttribute } from "better-auth/db";
import { listed } from "./checks.ts";
import {
  column,
  columnOf,
  compoundIndexes,
  creation,
  creationOrder,
  fieldIndex,
  writingOf,
  type MigrationColumn,
  type MigrationIndex,
  type MigrationTable,
  type MigrationWriter,
  type Wanted,
  type Writing,
} from "./migration.ts";
import { fittingTypes, keyTypes, type ServedTable } from "./tables.ts";

/** One of the local database's tables, as the command's entry reads it. */
export interface LocalTable {
  /** Each column's attribute type, by the column's name. */
  columns: ReadonlyMap<string, AttributeType>;
  /** Its indexes' columns, each index's in order. */
  indexes: readonly { columns: readonly string[] }[];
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
 * The columns a table the database has lacks, each to add, and a note on each column it has whose
 * type doesn't fit.
 */
function addedColumns(
  owner: string,
  table: LocalTable,
  writing: Writing,
  found: Missing,
): MigrationColumn[] {
  const served = writing.tables(owner);
  const columns: MigrationColumn[] = [];
  for (const [key, field] of Object.entries(served.fields)) {
    const name = columnOf(served, key, field);
    const type = table.columns.get(name);
    if (type === undefined) columns.push(added(key, owner, writing, found));
    const types = fittingTypes(field, writing.options);
    found.notes.push(...misfitNote(served.model.table, name, type, types));
  }
  return columns;
}

/** Whether `indexes` has one on the same columns, in the same order. */
function hasIndexOn(
  indexes: readonly { columns: readonly string[] }[],
  columns: readonly string[],
) {
  const key = columns.join("\0");
  return indexes.some((index) => index.columns.join("\0") === key);
}

/**
 * The indexes Better Auth wants on a table the database has, where it has none on the same
 * columns: a field's, unless its column is added (which brings it), and each on several columns.
 */
function addedIndexes(
  owner: string,
  table: LocalTable,
  writing: Writing,
  columns: readonly MigrationColumn[],
): MigrationIndex[] {
  const served = writing.tables(owner);
  const addedNames = new Set(columns.map((each) => each.name));
  const ofFields = Object.entries(served.fields)
    .filter(([, field]) => fieldIndex(field) !== "none")
    .map(([key, field]) => ({
      columns: [columnOf(served, key, field)],
      unique: fieldIndex(field) === "unique",
    }))
    .filter((index) => !addedNames.has(index.columns[0]!));
  const wanted: MigrationIndex[] = [];
  for (const index of [...ofFields, ...compoundIndexes(owner, writing)]) {
    if (!hasIndexOn([...table.indexes, ...wanted], index.columns)) wanted.push(index);
  }
  return wanted;
}

/**
 * The change that adds the columns and indexes a table the database has lacks, if it lacks any;
 * noting each column it has whose type doesn't fit, its key's included.
 */
function addition(
  owner: string,
  table: LocalTable,
  writing: Writing,
  found: Missing,
): MigrationTable | undefined {
  const served = writing.tables(owner);
  const name = served.model.table;
  const key = keyColumnOf(served);
  found.notes.push(...misfitNote(name, key, table.columns.get(key), keyTypes(writing.options)));
  const columns = addedColumns(owner, table, writing, found);
  const indexes = addedIndexes(owner, table, writing, columns);
  if (columns.length === 0 && indexes.length === 0) return undefined;
  return {
    name: `AddColumnsTo${served.model.modelName}`,
    table: name,
    columns,
    keys: new Map(),
    indexes,
    options: { integerId: false, textId: false, timestamps: false },
  };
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
    const change =
      table === undefined ? creation(key, writing) : addition(key, table, writing, found);
    if (change !== undefined) found.changes.push(change);
  }
  return found;
}

/** The SQL of each change, as `write` writes it; or, thrown, why one can't be written. */
function written(changes: readonly MigrationTable[], write: MigrationWriter): string {
  const sql = changes.map((change) => {
    const result = write(change);
    if (!result.ok) throw new Error(result.error);
    return result.sql;
  });
  return sql.join("");
}

/**
 * The migration that makes what a database's `tables` lack of Better Auth's (all of them, in an
 * empty database), in the SQL `write` writes: each table named as the adapter's Model for it
 * names it, a text key (an integer under `"serial"`), and its fields' columns and indexes. With
 * the tables it creates or adds to, and its notes.
 */
export function betterAuthMigration(
  wanted: Wanted,
  write: MigrationWriter,
  tables: ReadonlyMap<string, LocalTable> = new Map(),
): { sql: string; tables: string[]; notes: string[] } {
  const { changes, notes } = missingFrom(wanted, tables);
  const changed = changes.map((change) => change.table);
  return { sql: written(changes, write), tables: changed, notes };
}
