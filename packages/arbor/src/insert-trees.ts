// An insert's tree, a record's or a bulk insert's: its rows (a bulk insert's bound as JSON), and what it does when a row clashes with a unique index (skip it, or update it, #36, #451).
import { type Attribute, attributeFor } from "./attribute.ts";
import { rowGroups } from "./bulk-rows.ts";
import type { Assignment, CompiledTree } from "./compiler.ts";
import { writeUntypedValue } from "./conversion.ts";
import { schemaDatetimeStorage } from "./schema-datetime-storage.ts";
import type { Adapter } from "./adapter.ts";
import type { Model, ModelClass } from "./model.ts";
import { keyNames } from "./primary-key.ts";
import type * as Tree from "./sql/tree.ts";
import { param } from "./sql/tree.ts";
import { ColumnReference, ColumnValue, incoming, IncomingReference, SafeSql } from "./sql.ts";
import { isIgnoringColumns } from "./table-names.ts";

/**
 * What an insert does when a row conflicts with a unique index: skip it, or update it; through
 * an owner's hasMany, only a row that already has the `ownedBy` values the new row has (#451).
 */
export type Conflict =
  | { kind: "skip" }
  | {
      kind: "update";
      /** The attributes the conflict matches on, by their own names, never an alias (#532). */
      uniqueBy: readonly string[];
      /** What it updates, once resolved against the rows: none of what a clash keeps (#575). */
      update?: readonly string[];
      /** What `onDuplicate` sets each attribute it names to (#531). */
      set?: readonly AttributeSet[];
      touch?: string | undefined;
      ownedBy: readonly string[];
    };

/** An attribute an update sets, and to what: a fragment, a value, or its incoming value. */
export interface AttributeSet {
  readonly name: string;
  readonly value: unknown;
}

/** A bulk insert: its attributes, each row's values, what a conflict does, and what it returns. */
export interface BulkInsert {
  names: readonly string[];
  rows: readonly (readonly unknown[])[];
  conflict?: Conflict | undefined;
  returning: readonly string[];
  /** Whether `returning` is the default, as none was asked for (#697). */
  isReturningDefault?: boolean | undefined;
}

/**
 * `INSERT … RETURNING` the row (`*`, or the declared columns) for the given attribute values, or
 * `DEFAULT VALUES` for none. `returning` names the attributes to return instead; none returns
 * nothing.
 */
export function compileInsert(
  model: ModelClass<Model>,
  assignments: readonly Assignment[],
  returning?: readonly string[],
): CompiledTree {
  const returned = returningOf(model, returning);
  const attributes = assignments.map(([name]) => attributeFor(model, name));
  const rows: Tree.Rows =
    assignments.length === 0
      ? { kind: "defaultValues" }
      : {
          kind: "values",
          values: boundRow(
            attributes,
            assignments.map(([, value]) => value),
          ),
        };
  const tree: Tree.Insert = {
    kind: "insert",
    table: model.table,
    keys: keyColumns(model),
    columns: attributes.map(({ column }) => column),
    rows,
    ...returned,
  };
  return { tree, model };
}

/**
 * `INSERT` of several rows, all with the attributes `names`, bound as one JSON value, which the
 * database's writer reads them from: one statement and one bound value for the rows, whatever
 * their number, besides the values a conflict's `onDuplicate` binds (#531). Rows whose JSON would
 * pass the adapter's `maxValueBytes` take several statements, and a row whose JSON alone would
 * pass it binds each of its values apart, as `compileInsert` does (#392).
 */
export function compileInsertRows(
  { maxValueBytes, writer }: Adapter,
  model: ModelClass<Model>,
  { names, rows, conflict, returning, isReturningDefault = false }: BulkInsert,
): CompiledTree[] {
  const attributes = names.map((name) => attributeFor(model, name));
  const base = {
    kind: "insert" as const,
    table: model.table,
    keys: keyColumns(model),
    columns: attributes.map(({ column }) => column),
    ...(conflict === undefined ? {} : { conflict: conflictOf(model, conflict) }),
    ...returningOf(model, returning, isReturningDefault),
  };
  return rowGroups(model, names, rows, { maxBytes: maxValueBytes, forms: writer }).map((group) => {
    const groupRows: Tree.Rows =
      group.kind === "json"
        ? {
            kind: "jsonRows",
            json: param(group.value),
            cells: attributes.map(cellType),
            storedTypes: attributes.map(({ storedType }) => storedType),
            count: group.count,
          }
        : { kind: "values", values: boundRow(attributes, group.row) };
    return { tree: { ...base, rows: groupRows }, model };
  });
}

/** The columns of `model`'s primary key. */
const keyColumns = (model: ModelClass<Model>) =>
  keyNames(model).map((name) => attributeFor(model, name).column);

/** Each of `values`, stored as its attribute's column holds it, bound as itself. */
function boundRow(attributes: readonly Attribute[], values: readonly unknown[]): Tree.Param[] {
  return attributes.map((attribute, index) => bound(attribute, attribute.store(values[index])));
}

/** A stored `cell` of `attribute`, bound: hidden from `onQuery` when it's filtered (#83). */
function bound(attribute: Attribute, cell: unknown): Tree.Param {
  return param(attribute.boundCell(cell));
}

/** What a writer reading `attribute`'s cell from JSON needs to know of it. */
function cellType({ isBinary, isJson }: Attribute): Tree.CellType {
  if (isBinary) return "binary";
  return isJson ? "json" : "plain";
}

/**
 * What the insert returns: the whole row, or its declared columns when its Model ignores some,
 * or the columns of the attributes `returning` names; none returns nothing.
 */
function returningOf(
  model: ModelClass<Model>,
  returning: readonly string[] | undefined,
  isDefault = returning === undefined,
): { returning?: Tree.Returning } {
  if (returning?.length === 0) return {};
  if (returning === undefined && !isIgnoringColumns(model)) {
    return { returning: { kind: "row", ...(isDefault && { isDefault: true }) } };
  }
  const names =
    returning ??
    [...model.attributeDefinitions].filter(([, { virtual }]) => !virtual).map(([name]) => name);
  const columns = names.map((name) => attributeFor(model, name).column);
  return {
    returning: { kind: "columns", columns, ...(isDefault && { isDefault: true }) },
  };
}

/**
 * A conflict's node: skip, or update each `update` attribute to its incoming value, or what `set`
 * gives (#531), with `touch` and `ownedBy` resolved to their columns.
 */
function conflictOf(model: ModelClass<Model>, conflict: Conflict): Tree.Conflict {
  if (conflict.kind === "skip") return { kind: "skip" };
  const column = (name: string) => attributeFor(model, name).column;
  return {
    kind: "update",
    target: conflict.uniqueBy.map(column),
    sets: setsOf(conflict).map((set) => {
      const attribute = attributeFor(model, set.name);
      const { isJson, storedType } = attribute;
      return {
        column: attribute.column,
        value: setValue(model, set),
        isJson,
        isText: storedType === "string",
      };
    }),
    ...(conflict.touch === undefined ? {} : { touch: column(conflict.touch) }),
    ownedBy: conflict.ownedBy.map((name) => {
      const { column, storedType } = attributeFor(model, name);
      return { column, isText: storedType === "string" };
    }),
  };
}

/**
 * What an update sets: what `onDuplicate` gives, or each `update` attribute to its incoming
 * value. `update` leaves out what a clashing row keeps (`clashKeeps`, #575); unresolved, it sets
 * nothing.
 */
function setsOf(conflict: Extract<Conflict, { kind: "update" }>): readonly AttributeSet[] {
  return conflict.set ?? (conflict.update ?? []).map((name) => ({ name, value: incoming(name) }));
}

/** One value an update sets: its incoming value, a fragment, or a value bound. */
function setValue(model: ModelClass<Model>, { name, value }: AttributeSet): Tree.Expr {
  if (value instanceof IncomingReference) {
    return { kind: "incoming", column: attributeFor(model, value.attribute).column };
  }
  if (value instanceof SafeSql) return fragmentOf(model, value);
  const attribute = attributeFor(model, name);
  return bound(attribute, attribute.store(value));
}

/**
 * An upsert's `onDuplicate` fragment: its text kept, `column()` as the clashing row's, which
 * Postgres needs, and `incoming()` allowed (#531). What it interpolates becomes nodes.
 */
function fragmentOf(model: ModelClass<Model>, fragment: SafeSql): Tree.Raw {
  const parts: (string | Tree.Expr)[] = [fragment.strings[0] ?? ""];
  fragment.values.forEach((value, index) => {
    parts.push(fragmentValue(model, value), fragment.strings[index + 1] ?? "");
  });
  return { kind: "raw", parts };
}

/** One of a fragment's values: a column of the clashing row, an incoming value, or a value bound. */
function fragmentValue(model: ModelClass<Model>, value: unknown): Tree.Expr {
  if (value instanceof ColumnReference) {
    const { column } = attributeFor(model, value.attribute);
    return { kind: "column", table: model.table, column };
  }
  if (value instanceof IncomingReference) {
    return { kind: "incoming", column: attributeFor(model, value.attribute).column };
  }
  if (value instanceof ColumnValue) {
    // Normalized as an assigned value is (#354).
    const attribute = attributeFor(model, value.attribute);
    return bound(attribute, attribute.storeNormalized(value.assigned));
  }
  return param(writeUntypedValue(value, schemaDatetimeStorage(model)));
}
