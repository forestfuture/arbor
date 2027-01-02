// The counter cache's statements that a belongsTo's side and a hasMany owner's side share (#61): the UPDATE that changes counters on a target found by its key, and the parts it's built from, as SQL trees.
import { attributeFor } from "./attribute.ts";
import { type CompiledTree, textOf } from "./compiler.ts";
import { columnHolds, storedParam } from "./condition-values.ts";
import type { CounterCache } from "./counter-caches.ts";
import type { ModelClass } from "./model.ts";
import { type Compare, type Expr, param, type Predicate, type Update } from "./sql/tree.ts";

/** How a counter changes: up or down, by a value. */
export interface CounterChange {
  change: "+" | "-";
  by: Expr;
}

/** A target's key, each of its values bound as the target's attribute for it is stored. */
export function keyed({ targetKeyNames, target }: CounterCache, key: unknown): Expr[] {
  const values = targetKeyNames.length === 1 ? [key] : (key as readonly unknown[]);
  return targetKeyNames.map((name, index) =>
    storedParam(attributeFor(target, name), values[index]),
  );
}

/** Up by `by`, bound as the counter's value: hidden from `onQuery` if it's filtered. */
export function changeBy({ target, attribute }: CounterCache, by: number): CounterChange {
  return { change: "+", by: param(attributeFor(target, attribute).boundCell(by)) };
}

/** How the target's row is found: its keys compared as text, over a mixed-type link (#596), and a row that must exist. */
export interface TargetMatch {
  asTextKeys?: readonly string[];
  rowExists?: Predicate;
}

/**
 * `UPDATE … SET counter = COALESCE(counter, 0) <change> WHERE key = <key>` for several counters
 * of one target, found by one key (an attribute of `asTextKeys` compared as text, for a
 * mixed-type link, #596, and only while `rowExists` holds, when it's given), each changed by
 * `change`, in one UPDATE: Postgres changes a row once in one statement, so two UPDATEs of it in
 * one would keep only one change. `key` is a value, or a subquery finding it, for each of the
 * target's keys.
 */
export function compileCountersChange(
  counters: readonly CounterCache[],
  { change, by }: CounterChange,
  key: readonly Expr[],
  { asTextKeys = [], rowExists }: TargetMatch = {},
): CompiledTree<Update> {
  const { target, targetKeyNames } = counters[0]!;
  const sets = counters.map(({ attribute }) => {
    const { column } = attributeFor(target, attribute);
    return { column, value: { kind: "counter", column, change, by } } as const;
  });
  const keyMatches = targetKeyNames.map((name, index): Compare => {
    const attribute = attributeFor(target, name);
    const column = { kind: "column", column: attribute.column } as const;
    const left = asTextKeys.includes(name) ? textOf({ column, attribute }) : column;
    return { kind: "compare", operator: "=", left, right: key[index]! };
  });
  const conditions = rowExists === undefined ? keyMatches : [...keyMatches, rowExists];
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
