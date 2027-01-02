// Batch iteration (#347): `findEach`, `findInBatches` and `inBatches`, a Relation's records a batch at a time, each batch starting after the last one's primary key.
import { attributeFor } from "./attribute.ts";
import { IncompatibleRelation } from "./errors.ts";
import { eachOnce } from "./find.ts";
import type { RunnableQuery } from "./load.ts";
import { withoutRequestCache } from "./request-store.ts";
import { keyOrder } from "./finder-order.ts";
import { amongKeys, keyCompared } from "./key-conditions.ts";
import { primaryKeyOf, type Model, type ModelClass } from "./model.ts";
import { isKeyTuple, isComposite, isWholeKey, keyNames } from "./primary-key.ts";
import type { Condition, QueryDescription } from "./query.ts";

/**
 * What `findEach`, `findInBatches` and `inBatches` take; `K` is a primary key, a list of its
 * values for a composite one.
 */
export interface IterationOptions<K = string | number> {
  /** Records in each batch: each is one query. 1000 by default. */
  batchSize?: number;
  /** The primary key to start from, included: the smallest, or with `order: "desc"`, the largest. */
  start?: K;
  /** The primary key to finish at, included: the largest, or with `order: "desc"`, the smallest. */
  finish?: K;
  /** `"asc"` (the default) from the smallest primary key up, or `"desc"` from the largest down. */
  order?: "asc" | "desc";
}

/**
 * The records `iterated` matches, in primary-key order, as arrays of up to `batchSize`. What it
 * can't follow throws now, when it's called, rather than when the first batch is read.
 */
export function recordBatches<M extends Model>(
  iterated: RunnableQuery<M>,
  options: IterationOptions<unknown> = {},
): AsyncGenerator<M[], void, undefined> {
  checkIterable(iterated);
  return batchesOf(iterated, {
    batchSize: batchSizeOf(options.batchSize),
    direction: directionOf(options.order),
    bounds: boundsOf(iterated.model, options),
  });
}

/** How the batches are read: their size, their direction, and `start` and `finish`. */
interface Walk {
  batchSize: number;
  direction: "asc" | "desc";
  bounds: readonly Condition[];
}

/** Each batch, until one comes back short or the Relation's limit is reached. */
async function* batchesOf<M extends Model>(
  { model, query, runner }: RunnableQuery<M>,
  { batchSize, direction, bounds }: Walk,
): AsyncGenerator<M[], void, undefined> {
  let left = query.limit ?? Infinity;
  let pastLast: Condition[] = [];
  while (left > 0) {
    const limit = Math.min(batchSize, left);
    // Each batch is a query of its own, so keeping it in the request cache would only fill it.
    const rows = await withoutRequestCache(() =>
      runner.load({
        ...query,
        conditions: [...query.conditions, ...bounds, ...pastLast],
        order: keyOrder(model, direction),
        limit,
      }),
    );
    for (const row of rows) requireWholeKey(row, model);
    // A hasMany join gives a record once per linked row, next to each other in key order. Without
    // one, rows that look the same differ by less than a Date holds.
    const records = query.joins === undefined ? rows : eachOnce(rows);
    if (records.length > 0) yield records;
    if (rows.length < limit) return;
    left -= records.length;
    const last = primaryKeyOf(rows.at(-1)!);
    pastLast = [keyCompared(model, direction === "asc" ? ">" : "<", last)];
  }
}

/** Throws `IncompatibleRelation` for what a walk by primary key can't follow. */
function checkIterable({ model, query }: RunnableQuery<Model>): void {
  if (query.order.length > 0) {
    throw new IncompatibleRelation(
      `${model.name}'s batches go in primary-key order, so its Relation can't have an order of its own; remove it with reorder()`,
    );
  }
  if (query.offset !== undefined) {
    throw new IncompatibleRelation(
      `${model.name}'s batches start from the primary key, not an offset; use start instead of offset()`,
    );
  }
  if (
    query.distinct &&
    query.select &&
    !keyNames(model).every((name) => query.select!.includes(name))
  ) {
    throw new IncompatibleRelation(
      `${model.name}'s batches follow the primary key, which distinct() with select() doesn't load; select it too`,
    );
  }
}

/** `batchSize`, 1000 by default, or a `TypeError` if it isn't a whole number from 1. */
function batchSizeOf(batchSize: number | undefined): number {
  if (batchSize === undefined) return 1000;
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) {
    throw new TypeError(`batchSize must be a whole number from 1, not ${String(batchSize)}`);
  }
  return batchSize;
}

/** `order`, `"asc"` by default, or a `TypeError` if it's neither `"asc"` nor `"desc"`. */
function directionOf(order: string | undefined): "asc" | "desc" {
  if (order === undefined || order === "asc" || order === "desc") return order ?? "asc";
  throw new TypeError(`order must be "asc" or "desc", not ${JSON.stringify(order)}`);
}

/** The conditions `start` and `finish` put on the primary key, in `order`'s direction. */
function boundsOf(
  model: ModelClass,
  { start, finish, order }: IterationOptions<unknown>,
): Condition[] {
  const [from, to] = order === "desc" ? (["<=", ">="] as const) : ([">=", "<="] as const);
  return [
    ...(start === undefined ? [] : [keyCompared(model, from, boundOf(model, "start", start))]),
    ...(finish === undefined ? [] : [keyCompared(model, to, boundOf(model, "finish", finish))]),
  ];
}

/** `start` or `finish`, checked: one key, a list of its values for a composite one. */
function boundOf(model: ModelClass, name: "start" | "finish", key: unknown): unknown {
  if (!isComposite(model)) return key;
  if (isKeyTuple(model, key) && isWholeKey(model, key)) return key;
  throw new TypeError(
    `${name} takes one primary key of ${model.name}'s, a value for each of [${keyNames(model).join(", ")}]`,
  );
}

/**
 * Refuses a record whose composite key holds a NULL, which SQLite's tables allow unless they say
 * NOT NULL: no comparison finds it, and several rows may have the same one, so a batch could
 * skip some.
 */
function requireWholeKey(record: Model, model: ModelClass): void {
  if (!isComposite(model) || isWholeKey(model, primaryKeyOf(record))) return;
  const columns = keyNames(model).map((name) => attributeFor(model, name).column);
  throw new IncompatibleRelation(
    `${model.name}'s batches follow the primary key, and a row's has a NULL; make its columns (${columns.join(", ")}) NOT NULL`,
  );
}

/** The records `iterated` matches, one at a time, loaded in batches. */
export function eachRecord<M extends Model>(
  iterated: RunnableQuery<M>,
  options: IterationOptions<unknown> = {},
): AsyncGenerator<M, void, undefined> {
  return flattened(recordBatches(iterated, options));
}

/**
 * A Relation of each batch's records, made by `relationOf`: one query reads the batch's primary
 * keys, then it's the Relation with `where({ <primary key>: keys })`, keeping its conditions so a
 * row changed since doesn't match, and without its limit, which the keys already keep to.
 */
export function relationBatches<M extends Model, R>(
  iterated: RunnableQuery<M>,
  options: IterationOptions<unknown>,
  relationOf: (query: QueryDescription) => R,
): AsyncGenerator<R, void, undefined> {
  checkIterable(iterated);
  const { model, query } = iterated;
  const keysOnly = { ...query, select: keyNames(model), includes: undefined };
  return relationsOf(recordBatches({ ...iterated, query: keysOnly }, options), (keyed) =>
    relationOf({
      ...query,
      conditions: [...query.conditions, amongKeys(model, keyed.map(primaryKeyOf))],
      limit: undefined,
    }),
  );
}

/** Each batch's Relation. */
async function* relationsOf<M extends Model, R>(
  batches: AsyncIterable<M[]>,
  narrowedTo: (keyed: M[]) => R,
): AsyncGenerator<R, void, undefined> {
  for await (const records of batches) yield narrowedTo(records);
}

/** Each record of each batch. */
async function* flattened<M>(batches: AsyncIterable<M[]>): AsyncGenerator<M, void, undefined> {
  for await (const records of batches) yield* records;
}
