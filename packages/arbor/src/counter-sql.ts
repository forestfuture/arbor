// The counter cache's SQL that a belongsTo's side and a hasMany owner's side share (#61): the UPDATE that changes counters on a target found by its key, and the parts it's built from.
import { type Attribute, attributeFor } from "./attribute.ts";
import type { CompiledSql } from "./compiler.ts";
import type { CounterCache } from "./counter-caches.ts";
import { valueMark } from "./dialect.ts";
import type { ModelClass } from "./model.ts";
import { quoteIdentifier } from "./sql/quote.ts";

/** A part of a statement: its SQL text and the values it binds, in order. */
export interface SqlPart {
  sql: string;
  params: unknown[];
}

/** A target's key, `= ?` with `key` bound as the counter's target key. */
export function keyed({ target, targetKey }: CounterCache, key: unknown): SqlPart {
  const params: unknown[] = [];
  attributeFor(target, targetKey).bind(params, key);
  return { sql: valueMark, params };
}

/** `+ ?`, with `by` bound as the counter's value: hidden from `onQuery` if it's filtered. */
export function changeBy({ target, attribute }: CounterCache, by: number): SqlPart {
  const params: unknown[] = [];
  attributeFor(target, attribute).bindCells(params, by);
  return { sql: `+ ${valueMark}`, params };
}

/**
 * `UPDATE … SET counter = COALESCE(counter, 0) <change> WHERE key = <key>` for several counters
 * of one target, found by one key (compared as text when `asTextKey`, for a mixed-type link,
 * #596), each changed by `change` (an operator and its operand, `+ ?`), in one UPDATE: Postgres
 * changes a row once in one statement, so two UPDATEs of it in one would keep only one change.
 * `key` is the target's key or a subquery finding it.
 */
export function compileCountersChange(
  counters: readonly CounterCache[],
  change: SqlPart,
  key: SqlPart,
  asTextKey = false,
): CompiledSql {
  const { target, targetKey } = counters[0]!;
  const sets = counters.map(({ attribute }) => {
    const column = quoteIdentifier(attributeFor(target, attribute).column);
    return `${column} = COALESCE(${column}, 0) ${change.sql}`;
  });
  const keyAttribute = attributeFor(target, targetKey);
  const column = quoteIdentifier(keyAttribute.column);
  const keyColumn = asTextKey ? asText({ column, attribute: keyAttribute }) : column;
  return {
    sql: `UPDATE ${quoteIdentifier(target.table)} SET ${sets.join(", ")} WHERE ${keyColumn} = ${key.sql}`,
    params: [...counters.flatMap(() => change.params), ...key.params],
    model: target,
  };
}

/** A link's side as text, as SQL: a text attribute's quoted column as it is, any other's cast (#596). */
export const asText = ({ column, attribute }: { column: string; attribute: Attribute }) =>
  attribute.storedType === "string" ? column : `CAST(${column} AS TEXT)`;

/** `type = ?`: a polymorphic row's type naming the counter's target, its value bound. */
export function typeCondition(
  owner: ModelClass,
  { attribute, value }: NonNullable<CounterCache["type"]>,
  params: unknown[],
): string {
  const type = attributeFor(owner, attribute);
  type.bind(params, value);
  return `${quoteIdentifier(type.column)} = ${valueMark}`;
}
