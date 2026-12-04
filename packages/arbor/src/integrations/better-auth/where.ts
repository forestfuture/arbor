// Better Auth's `where` as Arbor conditions (#747): each operator onto a condition, and its `AND` and `OR` clauses as one group, `(and) AND (or1 OR or2)`.
import { contains, endsWith, eq, gt, gte, lt, lte, startsWith } from "@forestfuture/arbor";
import type { CleanedWhere } from "better-auth/adapters";
import type { ServedTable } from "./tables.ts";

/** A Relation over a served table's Model, as the adapter narrows it. */
export interface Query {
  where(conditions: Record<string, unknown>): Query;
  whereNot(conditions: Record<string, unknown>): Query;
  none(): Query;
  or(other: Query): Query;
  merge(other: Query): Query;
}

const comparisons = { lt, lte, gt, gte } as const;

const patterns = { contains, starts_with: startsWith, ends_with: endsWith } as const;

/** Whether a clause compares text without regard to case: its mode, on a string or strings. */
function isInsensitive({ mode, value }: CleanedWhere): boolean {
  if (mode !== "insensitive") return false;
  return Array.isArray(value)
    ? value.every((each) => typeof each === "string")
    : typeof value === "string";
}

/** An equality or list clause's value, compared ignoring case when its mode asks. */
function matched(clause: CleanedWhere): unknown {
  return isInsensitive(clause)
    ? eq(clause.value as string, { caseSensitive: false })
    : clause.value;
}

/**
 * An `eq` clause's value: an array on a `json` attribute is one value, so it's wrapped as a
 * one-item list, where Arbor would read it as "any of these".
 */
function equalTo(clause: CleanedWhere, table: ServedTable, attribute: string): unknown {
  const isJson = table.model.attributeDefinitions.get(attribute)?.type === "json";
  if (isJson && Array.isArray(clause.value)) return [clause.value];
  return matched(clause);
}

/** A clause's condition on its attribute, and whether it matches the rows the condition doesn't. */
type Condition = { value: unknown; negated: boolean } | "none";

/** A clause's condition. A comparison with `null` matches nothing. */
function conditionOf(clause: CleanedWhere, table: ServedTable, attribute: string): Condition {
  const { operator, value } = clause;
  switch (operator) {
    case "eq":
    case "ne":
      return { value: equalTo(clause, table, attribute), negated: operator === "ne" };
    case "in":
    case "not_in":
      return { value: matched(clause), negated: operator === "not_in" };
    case "lt":
    case "lte":
    case "gt":
    case "gte":
      return value === null ? "none" : { value: comparisons[operator](value), negated: false };
    default: {
      const caseSensitive = clause.mode !== "insensitive";
      return { value: patterns[operator](value as string, { caseSensitive }), negated: false };
    }
  }
}

/** One clause narrowing `query`. */
function narrowed(query: Query, clause: CleanedWhere, table: ServedTable): Query {
  const attribute = table.attributeOf(clause.field);
  const condition = conditionOf(clause, table, attribute);
  if (condition === "none") return query.none();
  // oxlint-disable-next-line arbor/stored-key-lookup -- Better Auth's values, normalized as an app's own conditions are
  const conditions = { [attribute]: condition.value };
  return condition.negated ? query.whereNot(conditions) : query.where(conditions);
}

/**
 * `query` narrowed by Better Auth's `where`: its `AND` clauses each, and its `OR` clauses as one
 * group ANDed onto them. `start` makes a fresh query of the same Model for each `OR` clause.
 */
export function withWhere(
  query: Query,
  where: readonly CleanedWhere[] | undefined,
  table: ServedTable,
  start: () => Query,
): Query {
  const clauses = where ?? [];
  const and = clauses.filter((clause) => clause.connector !== "OR");
  const or = clauses.filter((clause) => clause.connector === "OR");
  const narrowedByAnd = and.reduce(
    (narrowedSoFar, clause) => narrowed(narrowedSoFar, clause, table),
    query,
  );
  if (or.length === 0) return narrowedByAnd;
  const either = or
    .map((clause) => narrowed(start(), clause, table))
    .reduce((left, right) => left.or(right));
  return narrowedByAnd.merge(either);
}
