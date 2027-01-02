// The Relation methods that take or give primary keys: `find`, `ids`, `findEach` and `findInBatches`, between Relation and its count questions so relation.ts stays the chainable query's own.
import { eachRecord, recordBatches, type IterationOptions } from "./batch-iteration.ts";
import { ids, type ValueSource } from "./calculations.ts";
import { CountQuestions } from "./count-questions.ts";
import { findByIds, type GivenKey } from "./find.ts";
import type { CompositeKeyOf, IdOf, OneKey, RelationOfSingleKeyed } from "./key-types.ts";
import type { RunnableQuery } from "./load.ts";
import type { Model } from "./model.ts";

/** @internal What a Relation's methods by key run. */
export const runnable = Symbol("runnable");

/** @internal What a Relation's keys, counts and calculations are read from. */
export const valueSource = Symbol("valueSource");

/**
 * The methods by primary key every Relation has.
 * @unnamed
 */
export abstract class KeyMethods<M extends Model, S> extends CountQuestions<M> {
  /** @internal */
  abstract [runnable](): RunnableQuery<M>;

  /** @internal */
  abstract [valueSource](): ValueSource;

  /**
   * The record with this primary key, keeping this Relation's conditions. With several ids,
   * `find(1, 2)` or `find([1, 2])`, the records in the ids' order (or this Relation's order,
   * if it has one); `RecordNotFound` if any is missing. A composite key is a list of its values,
   * `find([shopId, id])`, and several are a list of those (#650).
   */
  async find(key: CompositeKeyOf<M, S>): Promise<M>;
  async find(keys: readonly CompositeKeyOf<M, S>[]): Promise<M[]>;
  async find(
    first: CompositeKeyOf<M, S>,
    second: CompositeKeyOf<M, S>,
    ...rest: CompositeKeyOf<M, S>[]
  ): Promise<M[]>;
  async find(this: RelationOfSingleKeyed, id: string | number): Promise<M>;
  async find(this: RelationOfSingleKeyed, ids: readonly (string | number)[]): Promise<M[]>;
  async find(
    this: RelationOfSingleKeyed,
    first: string | number,
    second: string | number,
    ...rest: (string | number)[]
  ): Promise<M[]>;
  async find(...args: unknown[]): Promise<M | M[]> {
    return findByIds(this[runnable](), args as GivenKey[]);
  }

  /**
   * Each record's primary key, in this Relation's order: `pluck` of the primary key, so a loaded
   * association's built records are left out. A composite key is a list of its values, as `find`
   * takes it (#650).
   */
  async ids(): Promise<IdOf<M, S>[]> {
    return (await ids(this[valueSource]())) as IdOf<M, S>[];
  }

  /**
   * Each record this Relation matches, in primary-key order, loaded a batch at a time (#347):
   * `for await (const user of User.findEach())`.
   */
  findEach(options?: IterationOptions<OneKey<M, S>>): AsyncIterable<M> {
    return eachRecord(this[runnable](), options);
  }

  /** This Relation's records as arrays of up to `batchSize`, in primary-key order (#347). */
  findInBatches(options?: IterationOptions<OneKey<M, S>>): AsyncIterable<M[]> {
    return recordBatches(this[runnable](), options);
  }
}
