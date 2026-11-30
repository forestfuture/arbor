// PROTOTYPE (#660), never merged: the compiler's half: a Model's insert or upsert built as a tree, every attribute resolved to its column and every value stored and bound.
import { type Attribute, attributeFor } from "../attribute.ts";
import { type AttributeSet, type BulkInsert, type Conflict } from "../bulk-insert-sql.ts";
import { rowGroups } from "../bulk-rows.ts";
import type { Assignment } from "../compiler.ts";
import { writeUntypedValue } from "../conversion.ts";
import type { Model, ModelClass } from "../model.ts";
import { ColumnReference, ColumnValue, incoming, IncomingReference, SafeSql } from "../sql.ts";
import { isIgnoringColumns } from "../table-names.ts";
import type * as Tree from "./tree.ts";
import { param } from "./tree.ts";

/** `value`, stored as `attribute`'s column holds it, as the one Param it binds. */
function bound(attribute: Attribute, value: unknown): Tree.Param {
  const params: unknown[] = [];
  attribute.bind(params, value);
  return param(params[0]);
}

/** The columns `returning` names, or the whole row (its declared columns when it ignores some). */
export function returningNode(
  model: ModelClass<Model>,
  returning: readonly string[] | undefined,
): Tree.Returning | undefined {
  if (returning?.length === 0) return undefined;
  if (returning === undefined && !isIgnoringColumns(model)) return { kind: "row" };
  const names =
    returning ??
    [...model.attributeDefinitions].filter(([, { virtual }]) => !virtual).map(([name]) => name);
  return { kind: "columns", columns: names.map((name) => attributeFor(model, name).column) };
}

/** One record's INSERT, or `DEFAULT VALUES` for no assignments. */
export function insertTree(
  model: ModelClass<Model>,
  assignments: readonly Assignment[],
  returning?: readonly string[],
): Tree.Insert {
  const attributes = assignments.map(([name]) => attributeFor(model, name));
  const rows: Tree.Rows =
    assignments.length === 0
      ? { kind: "defaultValues" }
      : { kind: "values", values: assignments.map(([, value], i) => bound(attributes[i]!, value)) };
  return {
    kind: "insert",
    table: model.table,
    columns: attributes.map(({ column }) => column),
    rows,
    returning: returningNode(model, returning),
  };
}

const cellType = ({ isBinary, isJson }: Attribute): Tree.CellType =>
  isBinary ? "binary" : isJson ? "json" : "plain";

/** A bulk insert's statements: its rows as JSON within `maxValueBytes`, a too-large row by value (#392). */
export function insertRowsTrees(
  model: ModelClass<Model>,
  { names, rows, conflict, returning }: BulkInsert,
  maxValueBytes: number | undefined,
): Tree.Insert[] {
  const attributes = names.map((name) => attributeFor(model, name));
  const base = {
    kind: "insert" as const,
    table: model.table,
    columns: attributes.map(({ column }) => column),
    ...(conflict === undefined ? {} : { conflict: conflictNode(model, conflict) }),
    returning: returningNode(model, returning),
  };
  return rowGroups(model, names, rows, maxValueBytes).map((group) => {
    const rowsNode: Tree.Rows =
      group.kind === "json"
        ? { kind: "jsonRows", json: param(group.value), cells: attributes.map(cellType) }
        : { kind: "values", values: attributes.map((a, i) => bound(a, group.row[i])) };
    return { ...base, rows: rowsNode };
  });
}

function conflictNode(model: ModelClass<Model>, conflict: Conflict): Tree.Conflict {
  if (conflict.kind === "skip") return { kind: "skip" };
  const column = (name: string) => attributeFor(model, name).column;
  const sets =
    conflict.set ??
    (conflict.update ?? []).map((name): AttributeSet => ({ name, value: incoming(name) }));
  return {
    kind: "update",
    target: conflict.uniqueBy.map(column),
    sets: sets.map((set) => ({
      column: column(set.name),
      value: setValue(model, set),
      isJson: attributeFor(model, set.name).isJson,
    })),
    ...(conflict.touch === undefined ? {} : { touch: column(conflict.touch) }),
    ownedBy: conflict.ownedBy.map(column),
  };
}

/** What an update sets an attribute to: its incoming value, a fragment, or a value bound. */
function setValue(model: ModelClass<Model>, { name, value }: AttributeSet): Tree.Expr {
  if (value instanceof IncomingReference) {
    return { kind: "incoming", column: attributeFor(model, value.attribute).column };
  }
  if (value instanceof SafeSql) return fragmentNode(model, value);
  return bound(attributeFor(model, name), value);
}

/**
 * An upsert's `onDuplicate` fragment: its text kept, `column()` as the clashing row's, and
 * `incoming()` allowed (#531). Each interpolated value is a node the writer writes.
 */
export function fragmentNode(model: ModelClass<Model>, fragment: SafeSql): Tree.Raw {
  const parts: (string | Tree.Expr)[] = [fragment.strings[0] ?? ""];
  fragment.values.forEach((value, index) => {
    parts.push(fragmentValue(model, value), fragment.strings[index + 1] ?? "");
  });
  return { kind: "raw", parts };
}

function fragmentValue(model: ModelClass<Model>, value: unknown): Tree.Expr {
  if (value instanceof ColumnReference) {
    return {
      kind: "column",
      table: model.table,
      column: attributeFor(model, value.attribute).column,
    };
  }
  if (value instanceof IncomingReference) {
    return { kind: "incoming", column: attributeFor(model, value.attribute).column };
  }
  if (value instanceof ColumnValue) {
    const attribute = attributeFor(model, value.attribute);
    const params: unknown[] = [];
    attribute.bindCells(params, attribute.storeNormalized(value.assigned));
    return param(params[0]);
  }
  return param(writeUntypedValue(value));
}
