// The conditions `where` and `whereNot` take (#438): the Model's own attributes, and an object of a joined association's attributes under its name, at any depth.
import { associationsOf } from "./association-fields.ts";
import { pathOf } from "./condition-names.ts";
import { IncompatibleRelation } from "./errors.ts";
import { Model, type ModelClass } from "./model.ts";
import { checkedConditions } from "./normalized-values.ts";
import {
  Conjunction,
  JoinedConditions,
  Negated,
  type Condition,
  type Join,
  type QueryDescription,
} from "./query.ts";
import { SafeSql } from "./sql.ts";

/** What `where` and `whereNot` are given: attributes, under association names too, or a fragment. */
type Given = Record<string, unknown> | SafeSql;

/**
 * `query` with `conditions` added (`where`, or `method` for its errors), those keyed by a joined
 * association on its join.
 */
export function withWhere(
  query: QueryDescription,
  conditions: Given,
  method = "where",
): QueryDescription {
  const added = conditionsOf(query, conditions, method);
  return added.length === 0 ? query : { ...query, conditions: [...query.conditions, ...added] };
}

/** `query` with `conditions` negated together (`whereNot`), joined ones included. */
export function withWhereNot(query: QueryDescription, conditions: Given): QueryDescription {
  const added = conditionsOf(query, conditions, "whereNot");
  if (added.length === 0) return query;
  const [only] = added;
  const negated = new Negated(added.length === 1 ? only! : new Conjunction(added));
  return { ...query, conditions: [...query.conditions, negated] };
}

/** The conditions `conditions` add to `query`: its own, then each joined association's. */
function conditionsOf(query: QueryDescription, conditions: Given, method: string): Condition[] {
  if (!hasAssociationKey(query.model, conditions)) {
    // Checked whole: a fragment, a string it refuses, or a lookup marked as stored.
    const checked: Condition | undefined = checkedConditions(query.model, conditions, method);
    return checked === undefined ? [] : [checked];
  }
  return levelConditions(rootLevel(query), conditions, { root: query.model, method });
}

/** Whether `conditions` is an object with a key naming one of `model`'s associations. */
function hasAssociationKey(model: ModelClass<Model>, conditions: unknown): boolean {
  if (typeof conditions !== "object" || conditions === null || conditions instanceof SafeSql) {
    return false;
  }
  const associations = associationsOf(model);
  return Object.keys(conditions).some((name) => associations.has(name));
}

/** The query's own level: its Model and its joins. */
export function rootLevel(query: QueryDescription): Level {
  return { model: query.model, joins: query.joins ?? [], path: "" };
}

/** Where a level of conditions applies: a Model, the joins made to it, and its join's path. */
export interface Level {
  readonly model: ModelClass<Model>;
  readonly joins: readonly Join[];
  readonly path: string;
}

/** Who was given the conditions, for errors: the query's Model, and its method. */
export interface Caller {
  readonly root: ModelClass<Model>;
  readonly method: string;
}

/**
 * One level's conditions: its Model's own attributes, checked and normalized as its, then each
 * association key's, on the join it names.
 */
function levelConditions(level: Level, conditions: object, caller: Caller): Condition[] {
  const associations = associationsOf(level.model);
  const entries = Object.entries(conditions);
  const given = Object.fromEntries(entries.filter(([name]) => !associations.has(name)));
  const joined = entries
    .filter(([name]) => associations.has(name))
    .flatMap(([name, value]) => joinedConditions(level, name, value, caller));
  const checked: Condition | undefined = checkedConditions(level.model, given, caller.method);
  if (checked === undefined) return joined;
  return [level.path === "" ? checked : new JoinedConditions(level.path, [checked]), ...joined];
}

/** The conditions under association `name`'s key, on its join, or a `TypeError` or refusal. */
function joinedConditions(level: Level, name: string, value: unknown, caller: Caller): Condition[] {
  const joined = joinAt(level, name, caller);
  requireAttributes(value, joined.path, caller);
  return levelConditions(joined, value, caller);
}

/** The level of association `name`'s join from `level`, or `IncompatibleRelation` if it isn't joined. */
export function joinAt(level: Level, name: string, caller: Caller): Level {
  const path = pathOf(level.path, name);
  const join = level.joins.find((each) => each.association === name);
  if (join === undefined) {
    throw new IncompatibleRelation(
      `${caller.root.name}.${caller.method}() names "${path}", which the query doesn't join; join it first, with joins("${name}") or leftJoins("${name}")`,
    );
  }
  return { model: join.model, joins: join.joins, path };
}

/** Throws `TypeError` unless `value` is an object of attributes: not a record, list or fragment. */
export function requireAttributes(
  value: unknown,
  path: string,
  caller: Caller,
): asserts value is object {
  const prefix = `${caller.root.name}.${caller.method}() gives "${path}"`;
  if (value instanceof Model) {
    throw new TypeError(
      `${prefix} a record; give its attributes ({ ${path}: { id: … } }), or its key to the foreign key`,
    );
  }
  if (!isAttributeObject(value)) {
    throw new TypeError(`${prefix} ${kindOf(value)}; give an object of its attributes`);
  }
}

/** Whether `value` is a plain object: what an association's key takes. */
function isAttributeObject(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

/** What a value given an association's key is, for its error. */
function kindOf(value: unknown): string {
  if (value instanceof SafeSql) return "an sql fragment, which merge() takes";
  if (Array.isArray(value)) return "a list";
  if (value === null || value === undefined) return String(value);
  return `a ${typeof value === "object" ? "value" : typeof value}`;
}
