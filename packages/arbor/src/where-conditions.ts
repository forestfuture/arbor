// The conditions `where` and `whereNot` take (#438): the Model's own attributes, and an object of a joined association's attributes under its name, at any depth.
import { associationsOf } from "./association-fields.ts";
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

/** `query` with `conditions` added (`where`), those keyed by a joined association on its join. */
export function withWhere(query: QueryDescription, conditions: Given): QueryDescription {
  const added = conditionsOf(query, conditions, "where");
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
  return levelConditions({ model: query.model, joins: query.joins ?? [], path: "" }, conditions, {
    root: query.model,
    method,
  });
}

/**
 * Throws `TypeError` when one of `names` is an association's: `rewhere` and `unscope` take only
 * the Model's own attributes, and leave a joined association's conditions as they are (#837).
 */
export function refuseAssociationKeys(
  model: ModelClass<Model>,
  names: readonly string[],
  method: string,
): void {
  const associations = associationsOf(model);
  const named = names.find((name) => associations.has(name));
  if (named === undefined) return;
  throw new TypeError(
    `${model.name}.${method}() names the association "${named}"; it takes ${model.name}'s own attributes, and a joined association's conditions stay`,
  );
}

/** Whether `conditions` is an object with a key naming one of `model`'s associations. */
function hasAssociationKey(model: ModelClass<Model>, conditions: unknown): boolean {
  if (typeof conditions !== "object" || conditions === null || conditions instanceof SafeSql) {
    return false;
  }
  const associations = associationsOf(model);
  return Object.keys(conditions).some((name) => associations.has(name));
}

/** Where a level of conditions applies: a Model, the joins made to it, and its join's path. */
interface Level {
  readonly model: ModelClass<Model>;
  readonly joins: readonly Join[];
  readonly path: string;
}

/** Who was given the conditions, for errors: the query's Model, and its method. */
interface Caller {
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
  const path = level.path === "" ? name : `${level.path}.${name}`;
  requireAttributes(value, path, caller);
  const join = level.joins.find((each) => each.association === name);
  if (join === undefined) {
    throw new IncompatibleRelation(
      `${caller.root.name}.${caller.method}() names "${path}", which the query doesn't join; join it first, with joins("${name}") or leftJoins("${name}")`,
    );
  }
  return levelConditions({ model: join.model, joins: join.joins, path }, value, caller);
}

/** Throws `TypeError` unless `value` is an object of attributes: not a record, list or fragment. */
function requireAttributes(value: unknown, path: string, caller: Caller): asserts value is object {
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
