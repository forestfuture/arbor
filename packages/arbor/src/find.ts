// `find` by primary key: one id or several, in order, keeping a Relation's conditions; `RecordNotFound` when any is missing.
import { attributeFor } from "./attribute.ts";
import { RecordNotFound } from "./errors.ts";
import { normalizedConditions } from "./normalized-values.ts";
import { shownKey, shownNamedKey } from "./filtering.ts";
import type { QueryRunner, RunnableQuery } from "./load.ts";
import { primaryKeyOf, type Model, type ModelClass } from "./model.ts";
import { amongKeys } from "./key-conditions.ts";
import {
  givenTuples,
  isComposite,
  keyConditions,
  keyFrom,
  keyIdentity,
  keyNames,
  keyValues,
} from "./primary-key.ts";
import { refuseReferenceValue } from "./sql.ts";
import type { Condition, QueryDescription } from "./query.ts";

/**
 * The finder rules: `query`'s conditions (plus `extra`), joins, includes and read-only mark (#358),
 * full rows, no order.
 */
function finderQuery(query: QueryDescription, extra?: Condition): QueryDescription {
  const conditions = extra === undefined ? query.conditions : [...query.conditions, extra];
  const { model, joins, includes, readonly } = query;
  return {
    model,
    conditions,
    order: [],
    includes,
    ...(joins !== undefined && { joins }),
    ...(readonly !== undefined && { readonly }),
  };
}

/** One row `query` matches by the finder rules (plus `extra`), or null. */
export async function findOne<M extends Model>(
  runner: QueryRunner<M>,
  query: QueryDescription,
  extra?: Condition,
): Promise<M | null> {
  const [record] = await runner.load({ ...finderQuery(query, extra), limit: 1 });
  return record ?? null;
}

/** The record with primary key `id`, normalized (#354), that `query` matches, or `RecordNotFound`. */
async function findById<M extends Model>(
  runner: QueryRunner<M>,
  query: QueryDescription,
  id: unknown,
): Promise<M> {
  const { model } = query;
  const key = normalizedConditions(model, keyConditions(model, id));
  const record = await findOne(runner, query, key);
  if (record === null) {
    throw new RecordNotFound(`${model.name} with ${shownNamedKey(model, id)} not found`);
  }
  return record;
}

/**
 * The records with primary keys `ids` that `query` matches, in the ids' order, or in `query`'s
 * when it has one; `RecordNotFound` if any is missing.
 */
async function findSome<M extends Model>(
  runner: QueryRunner<M>,
  query: QueryDescription,
  ids: readonly unknown[],
): Promise<M[]> {
  const { model } = query;
  const loaded = await runner.load({
    ...finderQuery(query, amongKeys(model, ids)),
    order: query.order,
  });
  // A hasMany join finds a record once for each linked record (#24): each is found once.
  const records = eachOnce(loaded);
  if (records.length < ids.length) {
    throw new RecordNotFound(
      `Couldn't find all ${model.name} records with '${keyNames(model).join(", ")}': ` +
        `(${ids.map((id) => shownKey(model, id)).join(", ")}) ` +
        `(found ${records.length} results, but was looking for ${ids.length})`,
    );
  }
  if (query.order.length > 0) return records;
  return inKeyOrder(records, ids);
}

/**
 * The primary keys `find(...)` looks up: each cast to the key's type as a condition is and
 * normalized (#354), then each once. One that can't be cast stays as given, matches nothing,
 * and is reported missing.
 */
function keysToFind(model: ModelClass, ids: readonly unknown[]): unknown[] {
  const normalized = (id: unknown) => {
    const values = keyValues(model, id);
    const given = new Map(keyNames(model).map((name, index) => [name, values[index]]));
    return keyFrom(model, (name) => attributeFor(model, name).normalizedCondition(given.get(name)));
  };
  const keys = ids.map(normalized);
  return [...new Map(keys.map((key) => [keyIdentity(key), key])).values()];
}

/** `records` without a later one with the same primary key: a join's repeated rows. */
export function eachOnce<M extends Model>(records: readonly M[]): M[] {
  const seen = new Set<unknown>();
  return records.filter((record) => {
    const key = keyIdentity(primaryKeyOf(record));
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Found `records` in the order of their primary keys in `keys`. */
function inKeyOrder<M extends Model>(records: readonly M[], keys: readonly unknown[]): M[] {
  const byKey = new Map(records.map((record) => [keyIdentity(primaryKeyOf(record)), record]));
  return keys.map((key) => byKey.get(keyIdentity(key)) as M);
}

/** One of `find`'s arguments: a primary key, several, or a composite key's values (#650). */
export type GivenKey = string | number | readonly unknown[];

/**
 * What `find(...args)` finds: one record for one id, else an array, in the ids' or the query's
 * order. A `column()`, typed value or `incoming()` given as an id throws `TypeError` (#546).
 */
export async function findByIds<M extends Model>(
  { model, query, runner }: RunnableQuery<M>,
  args: readonly GivenKey[],
): Promise<M | M[]> {
  for (const id of args.flat(2))
    refuseReferenceValue(id, `find() gives ${keyNames(model).join(", ")}`, {
      takesFragment: false,
    });
  if (isComposite(model)) {
    const { isOne, keys } = givenTuples(model, args, "find");
    return isOne
      ? findById(runner, query, keys[0])
      : findSome(runner, query, keysToFind(model, keys));
  }
  const [only] = args;
  if (args.length === 1 && (typeof only === "string" || typeof only === "number")) {
    return findById(runner, query, only);
  }
  const ids = keysToFind(model, args.flat());
  return ids.length === 0 ? [] : findSome(runner, query, ids);
}
