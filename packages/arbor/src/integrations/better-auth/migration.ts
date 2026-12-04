// The SQL that makes Better Auth's tables (#747), under the names its Models give them, written by a database's migration code: what `runMigrations` applies in the adapter's tests, and the tables `npx auth generate` writes (#749).
import type { BetterAuthOptions } from "better-auth";
import type { BetterAuthDBSchema, DBFieldAttribute } from "better-auth/db";
import { Model } from "@forestfuture/arbor";
import {
  attributeType,
  fieldNameOf,
  isKeyReference,
  isSerial,
  servedTables,
  type ModelClass,
  type ServedTable,
  type ServedTables,
} from "./tables.ts";

/**
 * A column, as a database's migration code takes it (`ColumnArg` in `@forestfuture/arbor/cli`,
 * which code that runs on Workers can't import).
 */
export interface MigrationColumn {
  name: string;
  type: "string" | "integer" | "boolean" | "datetime" | "json" | "references";
  notNull: boolean;
  index: "none" | "index" | "unique";
  references?: string;
  referencedKey?: "text" | "integer";
  onDelete?: "cascade" | "set null" | "set default" | "restrict" | "no action";
  caseSensitive?: boolean;
  unlimited?: boolean;
  /** A literal default, for a required column added to a table that has rows. */
  default?: string | number | boolean;
}

/** A table to create, as a database's migration code takes it (its `MigrationChange`). */
export interface MigrationTable {
  name: string;
  table: string;
  columns: readonly MigrationColumn[];
  keys: ReadonlyMap<string, string>;
  indexes: readonly MigrationIndex[];
  options: { integerId: boolean; textId: boolean; timestamps: false };
}

/** A database's migration code: its plugin's `migration`. */
export type MigrationWriter = (
  change: MigrationTable,
) => { ok: true; sql: string } | { ok: false; error: string };

/** Better Auth's tables for a set of options, and the app's Models for some of them. */
export interface Wanted {
  schema: BetterAuthDBSchema;
  options: BetterAuthOptions;
  models?: Readonly<Record<string, ModelClass>>;
}

/** Better Auth's tables, and what serves them. */
export interface Writing {
  schema: BetterAuthDBSchema;
  tables: ServedTables;
  options: BetterAuthOptions;
}

/** Better Auth's tables as they're written: each served by the app's Model, or one built for it. */
export function writingOf({ schema, options, models = {} }: Wanted): Writing {
  return { schema, tables: servedTables(schema, options, models), options };
}

/**
 * A field's column name, from the attribute its table's Model holds it in; or, when the app's
 * Model has no attribute for it yet, the column Arbor names for one.
 */
export function columnOf(table: ServedTable, key: string, field: DBFieldAttribute): string {
  const attribute = table.attributeOf(fieldNameOf(key, field));
  const definition = table.model.attributeDefinitions.get(attribute);
  return (
    definition?.column ??
    Model.define({ [attribute]: "string" }).attributeDefinitions.get(attribute)!.column
  );
}

/** Whether one of a table's compound indexes, which need a column's length on MySQL, has a field. */
function isInCompoundIndex(writing: Writing, modelKey: string, key: string): boolean {
  const { indexes = [] } = writing.schema[modelKey]!;
  return indexes.some(({ fields }) => fields.includes(key));
}

/**
 * A field as a column: a reference to its model's table, or its attribute's type. A reference to
 * a field other than `id` holds that field's value, with no foreign key. A string no index needs
 * holds text of any length.
 */
export function column(
  key: string,
  field: DBFieldAttribute,
  owner: string,
  writing: Writing,
): MigrationColumn {
  const index = field.unique === true ? "unique" : field.index === true ? "index" : "none";
  const base = {
    name: columnOf(writing.tables(owner), key, field),
    notNull: field.required !== false,
    index,
  } as const;
  const { references } = field;
  if (references !== undefined && isKeyReference(field)) {
    return {
      ...base,
      type: "references",
      references: writing.tables(references.model).model.table,
      referencedKey: isSerial(writing.options) ? "integer" : "text",
      onDelete: references.onDelete ?? "cascade",
    } satisfies MigrationColumn;
  }
  const type = attributeType(field, writing.options) as MigrationColumn["type"];
  const isString = type === "string";
  const unlimited = isString && index === "none" && !isInCompoundIndex(writing, owner, key);
  return { ...base, type, caseSensitive: isString, unlimited } satisfies MigrationColumn;
}

/** An index, as a database's migration code takes it: its columns, by name, in order. */
export interface MigrationIndex {
  columns: readonly string[];
  unique: boolean;
}

/** A table's indexes on several columns, by their columns' names. */
export function compoundIndexes(modelKey: string, writing: Writing): MigrationIndex[] {
  const served = writing.tables(modelKey);
  const { fields, indexes = [] } = writing.schema[modelKey]!;
  return indexes.map(({ fields: keys, unique }) => ({
    columns: keys.map((key) => columnOf(served, key, fields[key]!)),
    unique: unique === true,
  }));
}

/** The change that creates one of Better Auth's tables. */
export function creation(modelKey: string, writing: Writing): MigrationTable {
  const served = writing.tables(modelKey);
  const { fields } = writing.schema[modelKey]!;
  const serial = isSerial(writing.options);
  return {
    name: `Create${served.model.modelName}`,
    table: served.model.table,
    columns: Object.entries(fields).map(([key, field]) => column(key, field, modelKey, writing)),
    keys: new Map(),
    indexes: compoundIndexes(modelKey, writing),
    options: { integerId: serial, textId: !serial, timestamps: false },
  };
}

/**
 * The model keys of the tables to create, in Better Auth's order, each after the tables it
 * references; leaving out those it marks `disableMigrations`.
 */
export function creationOrder(schema: BetterAuthDBSchema): string[] {
  const keys = Object.keys(schema)
    .filter((key) => schema[key]!.disableMigrations !== true)
    .sort((a, b) => (schema[a]!.order ?? Infinity) - (schema[b]!.order ?? Infinity));
  const ordered: string[] = [];
  const visiting = new Set<string>();
  const visit = (key: string) => {
    if (visiting.has(key) || !keys.includes(key)) return;
    visiting.add(key);
    for (const field of Object.values(schema[key]!.fields)) {
      if (field.references !== undefined) visit(field.references.model);
    }
    ordered.push(key);
  };
  keys.forEach(visit);
  return ordered;
}

/** The SQL of each change, as `write` writes it; or, thrown, why one can't be written. */
export function written(changes: readonly MigrationTable[], write: MigrationWriter): string {
  const sql = changes.map((change) => {
    const result = write(change);
    if (!result.ok) throw new Error(result.error);
    return result.sql;
  });
  return sql.join("");
}

/**
 * The SQL that creates Better Auth's tables in an empty database, from `schema` (Better Auth's
 * tables for `options`), in the SQL `write` writes: each table named as the adapter's Model for
 * it names it, a text key (an integer under `"serial"`), and its fields' columns and indexes.
 */
export function betterAuthMigration(
  schema: BetterAuthDBSchema,
  options: BetterAuthOptions,
  write: MigrationWriter,
): { sql: string; tables: string[] } {
  const writing = writingOf({ schema, options });
  const changes = creationOrder(schema).map((key) => creation(key, writing));
  return { sql: written(changes, write), tables: changes.map((change) => change.table) };
}
