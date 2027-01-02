// A database's tables as the generated schema declares them, from columns an adapter's reader has converted: keys, attribute names and export names checked; and each table's key type, for the references a migration adds.
import type { GeneratedTable, Spec, TableIndex, TablesResult } from "../adapter.ts";
import { byName } from "../project/migrations.ts";
import { attributeName, exportName } from "../project/names.ts";
import { underscore } from "../../src/naming.ts";
import { keyNames } from "../../src/primary-key.ts";

/** What a column became, or why it can't be one, plus a note when its type was guessed. */
export type Converted =
  | { ok: true; attribute: string; spec: Spec; note?: string; textDate?: true }
  | { ok: false; error: string };

/** The least a reader knows of a column: its table, its name, and its place in the key. */
export interface ReadColumn {
  table: string;
  name: string;
  /** Its place in the table's primary key, from 1, as the key lists its columns; null outside it. */
  keyPosition: number | null;
}

/** A table an adapter read: its columns in order. */
export interface ReadTable<C extends ReadColumn> {
  name: string;
  columns: readonly C[];
  /** Its key column's type, as the database declares it, for the columns that reference it. */
  keyType?: string;
  /** Its indexes, which the result carries beside the tables, out of the generated schema. */
  indexes: readonly TableIndex[];
}

/** How an adapter reads its columns: each one converted, and what to say of a table without a key. */
export interface Reading<C extends ReadColumn> {
  convert: (column: C) => Converted;
  /** The error for a table with no primary key, saying what to give it. */
  missingKey: (table: string) => string;
  /** What to say of a composite key's columns, if anything (#650). */
  compositeKeyNote?: (table: string, columns: readonly C[]) => string | undefined;
}

/**
 * What reading columns turns up besides attributes: the errors that stop a schema, the notes to
 * print, and the datetime columns (`table.column`) whose default writes date text that sorts
 * apart from ISO text (#143).
 */
interface Findings {
  errors: string[];
  notes: string[];
  textDates: string[];
}

const noFindings = (): Findings => ({ errors: [], notes: [], textDates: [] });

function merge(into: Findings, from: Findings): void {
  into.errors.push(...from.errors);
  into.notes.push(...from.notes);
  into.textDates.push(...from.textDates);
}

/** A table's attributes, in column order, with what their columns turn up. */
function attributesOf<C extends ReadColumn>(
  columns: readonly C[],
  convert: Reading<C>["convert"],
): { attributes: Record<string, Spec> } & Findings {
  const attributes = new Map<string, Spec>();
  const found = noFindings();
  const columnOf = new Map<string, string>();
  for (const column of columns) {
    const converted = convert(column);
    if (!converted.ok) {
      found.errors.push(converted.error);
      continue;
    }
    const { attribute, spec, note, textDate } = converted;
    const taken = columnOf.get(attribute);
    if (taken !== undefined) {
      found.errors.push(
        `${column.table}: columns ${taken} and ${column.name} would both be the attribute ${attribute}; rename one`,
      );
    }
    columnOf.set(attribute, column.name);
    attributes.set(attribute, spec);
    if (note !== undefined) found.notes.push(note);
    if (textDate) found.textDates.push(`${column.table}.${column.name}`);
  }
  return { attributes: Object.fromEntries(attributes), ...found };
}

/** One table's schema, or the errors that stop it from being generated. */
function tableSchema<C extends ReadColumn>(
  table: ReadTable<C>,
  reading: Reading<C>,
): { table?: GeneratedTable } & Findings {
  const { name, columns, keyType } = table;
  const key = keyColumnsOf(columns);
  if (key.length === 0) return { ...noFindings(), errors: [reading.missingKey(name)] };
  const { attributes: read, ...found } = attributesOf(columns, reading.convert);
  const keyAttributes = key.map((column) => attributeName(column.name));
  const isComposite = key.length > 1;
  const note = isComposite ? reading.compositeKeyNote?.(name, key) : undefined;
  if (note !== undefined) found.notes.push(note);
  const primaryKey = isComposite ? keyAttributes : keyAttributes[0]!;
  const attributes = isComposite ? withGeneratedIdOnly(read, keyAttributes) : read;
  const withKeyType = keyType === undefined || isComposite ? {} : { keyType };
  const generated = { name, exportName: exportName(name), primaryKey, attributes };
  return { table: { ...generated, ...withKeyType }, ...found };
}

/** A table's primary key's columns, in the key's order. */
function keyColumnsOf<C extends ReadColumn>(columns: readonly C[]): C[] {
  return columns
    .filter((column) => column.keyPosition !== null)
    .sort((a, b) => a.keyPosition! - b.keyPosition!);
}

/**
 * A composite key's attributes as a Model takes them: only its `id` is made in code (#650). The
 * others say whose it is, as a shop's `shopId` does, so a record without one must not get one.
 */
function withGeneratedIdOnly(
  attributes: Record<string, Spec>,
  key: readonly string[],
): Record<string, Spec> {
  const given = new Set(key.filter((name) => name !== "id"));
  return Object.fromEntries(
    Object.entries(attributes).map(([name, { generateId, ...spec }]) => [
      name,
      generateId === undefined || given.has(name) ? spec : { ...spec, generateId },
    ]),
  );
}

/** Tables whose names become the same export (`line_items`, `line-items` → `lineItems`). */
function exportCollisions(names: readonly string[]): string[] {
  const seen = new Map<string, string>();
  const errors: string[] = [];
  for (const name of names) {
    const as = exportName(name);
    const other = seen.get(as);
    if (other !== undefined) {
      errors.push(`${other} and ${name} would both be exported as ${as}; rename one of the tables`);
    }
    seen.set(as, name);
  }
  return errors;
}

/**
 * The generated schema's tables, from the tables an adapter read, in alphabetical order (so the
 * result only changes with the schema), and their indexes; or every error that stops them.
 */
export function generatedSchema<C extends ReadColumn>(
  read: readonly ReadTable<C>[],
  reading: Reading<C>,
): TablesResult {
  const sorted = [...read].sort((a, b) => byName(a.name, b.name));
  const found = noFindings();
  found.errors.push(...exportCollisions(sorted.map((table) => table.name)));
  const tables: GeneratedTable[] = [];
  for (const table of sorted) {
    const result = tableSchema(table, reading);
    merge(found, result);
    if (result.table !== undefined) tables.push(result.table);
  }
  const { errors, notes, textDates } = found;
  if (errors.length > 0) return { ok: false, errors };
  const indexes = Object.fromEntries(sorted.map((table) => [table.name, table.indexes]));
  return { ok: true, tables, indexes, notes, textDates };
}

/**
 * Each table's key column's type, for the columns that reference it: as the adapter read it, or
 * else by its attribute's type. Not a composite key's, which one column can't reference.
 */
export function keyTypesOf(tables: readonly GeneratedTable[]): Map<string, string> {
  return new Map(
    tables.flatMap(({ name, primaryKey, attributes, keyType }): [string, string][] => {
      if (typeof primaryKey !== "string") return [];
      const { type } = attributes[primaryKey]!;
      return [[name, keyType ?? (type === "integer" ? "INTEGER" : "TEXT")]];
    }),
  );
}

/** A composite key's columns, in order, as the database names them (#650). */
export function compositeKeyColumns({ primaryKey, attributes }: GeneratedTable): string[] {
  return keyNames({ primaryKey }).map((name) => attributes[name]!.column ?? underscore(name));
}
