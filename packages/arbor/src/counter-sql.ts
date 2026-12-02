// The counter cache's statements that a belongsTo's side and a hasMany owner's side share (#61): the UPDATE that changes counters on a target found by its key, and the parts it's built from, as SQL trees.
import { attributeFor } from "./attribute.ts";
import { type CompiledSql, type CompiledTree, textOf } from "./compiler.ts";
import { columnHolds } from "./condition-values.ts";
import type { CounterCache } from "./counter-caches.ts";
import { valueMark } from "./dialect.ts";
import type { ModelClass } from "./model.ts";
import { quoteIdentifier } from "./sql/quote.ts";
import { type Compare, type Expr, param, type Predicate, type Update } from "./sql/tree.ts";

/** A part of a statement: its SQL text and the values it binds, in order. */
export interface SqlPart {
  sql: string;
  params: unknown[];
}

/** A target's key, `= ?` with `key` bound as the counter's target key. */
export function keyedSql({ target, targetKey }: CounterCache, key: unknown): SqlPart {
  const params: unknown[] = [];
  attributeFor(target, targetKey).bind(params, key);
  return { sql: valueMark, params };
}

/**
 * `UPDATE … SET counter = COALESCE(counter, 0) <change> WHERE key = <key>` for several counters
 * of one target, found by one key, each changed by `change` (an operator and its operand), in
 * one UPDATE, as SQL: what a bulk removal's counters are still written as.
 */
export function compileCountersChangeSql(
  counters: readonly CounterCache[],
  change: SqlPart,
  key: SqlPart,
): CompiledSql {
  const { target, targetKey } = counters[0]!;
  const sets = counters.map(({ attribute }) => {
    const column = quoteIdentifier(attributeFor(target, attribute).column);
    return `${column} = COALESCE(${column}, 0) ${change.sql}`;
  });
  const column = quoteIdentifier(attributeFor(target, targetKey).column);
  return {
    sql: `UPDATE ${quoteIdentifier(target.table)} SET ${sets.join(", ")} WHERE ${column} = ${key.sql}`,
    params: [...counters.flatMap(() => change.params), ...key.params],
    model: target,
  };
}

/** How a counter changes: up or down, by a value. */
export interface CounterChange {
  change: "+" | "-";
  by: Expr;
}

/** A target's key, bound as the counter's target key. */
export function keyed({ target, targetKey }: CounterCache, key: unknown): Expr {
  const attribute = attributeFor(target, targetKey);
  return param(attribute.boundCell(attribute.store(key)));
}

/** Up by `by`, bound as the counter's value: hidden from `onQuery` if it's filtered. */
export function changeBy({ target, attribute }: CounterCache, by: number): CounterChange {
  return { change: "+", by: param(attributeFor(target, attribute).boundCell(by)) };
}

/** How the target's row is found: its key compared as text for a mixed-type link (#596), and a row that must exist. */
export interface TargetMatch {
  asTextKey?: boolean;
  rowExists?: Predicate;
}

/**
 * `UPDATE … SET counter = COALESCE(counter, 0) <change> WHERE key = <key>` for several counters
 * of one target, found by one key (compared as text when `asTextKey`, for a mixed-type link,
 * #596, and only while `rowExists` holds, when it's given), each changed by `change`, in one
 * UPDATE: Postgres changes a row once in one statement, so two UPDATEs of it in one would keep
 * only one change. `key` is the target's key or a subquery finding it.
 */
export function compileCountersChange(
  counters: readonly CounterCache[],
  { change, by }: CounterChange,
  key: Expr,
  { asTextKey = false, rowExists }: TargetMatch = {},
): CompiledTree<Update> {
  const { target, targetKey } = counters[0]!;
  const sets = counters.map(({ attribute }) => {
    const { column } = attributeFor(target, attribute);
    return { column, value: { kind: "counter", column, change, by } } as const;
  });
  const keyAttribute = attributeFor(target, targetKey);
  const column = { kind: "column", column: keyAttribute.column } as const;
  const keyColumn = asTextKey ? textOf({ column, attribute: keyAttribute }) : column;
  const keyMatch: Compare = { kind: "compare", operator: "=", left: keyColumn, right: key };
  const conditions = rowExists === undefined ? [keyMatch] : [keyMatch, rowExists];
  const tree: Update = {
    kind: "update",
    table: target.table,
    sets,
    target: { kind: "matching", conditions },
  };
  return { tree, model: target };
}

/** A polymorphic row's type naming the counter's target, its value bound. */
export function typeCondition(
  owner: ModelClass,
  { attribute, value }: NonNullable<CounterCache["type"]>,
): Predicate {
  const type = attributeFor(owner, attribute);
  return columnHolds(type, type.store(value));
}
