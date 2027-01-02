// A Model's statics that write by primary key: `destroy`, `delete`, and the counters', each for one key or several.

import { amount, type CounterOptions, type Counters } from "./counters.ts";
import type { NumberAttributeKey } from "./attribute-writes.ts";
import { givenKeys } from "./key-conditions.ts";
import type { CompositeKeyFor, SingleKeyedClass } from "./key-types.ts";
import type { CollectionName, Model, ModelClass, QueryableClass } from "./model.ts";
import { defineStatic } from "./static-methods.ts";
import { resetCounters } from "./owners-counter.ts";
import { isComposite, singleKeyOf } from "./primary-key.ts";
import { destroyTogether } from "./records-together.ts";
import { linkedToOwner, type Scoped } from "./relation-scopes.ts";
import { queryOf } from "./query.ts";

/**
 * A primary key, or several, as `find` takes them.
 * @unnamed
 */
type Keys = string | number | readonly (string | number)[];

/**
 * A composite primary key, or several.
 * @unnamed
 */
type CompositeKeysFor<C extends ModelClass> = CompositeKeyFor<C> | readonly CompositeKeyFor<C>[];

/**
 * Writes by primary key, statics only: a hasMany's `destroy` and `delete` take records instead.
 * @unnamed
 */
export interface KeyedWriteStatics {
  /**
   * Finds the records with these primary keys, as `find` does (`RecordNotFound` if one is
   * missing, before anything is destroyed), and destroys them together, callbacks and dependents
   * included: if one refuses, it throws `RecordNotDestroyed` and nothing is destroyed. Resolves
   * to the record, or the records in the order given.
   */
  destroy: {
    <C extends QueryableClass>(this: C, key: CompositeKeyFor<C>): Promise<InstanceType<C>>;
    <C extends QueryableClass>(
      this: C,
      keys: readonly CompositeKeyFor<C>[],
    ): Promise<InstanceType<C>[]>;
    <C extends SingleKeyedClass>(this: C, id: string | number): Promise<InstanceType<C>>;
    <C extends SingleKeyedClass>(
      this: C,
      ids: readonly (string | number)[],
    ): Promise<InstanceType<C>[]>;
  };
  /**
   * Deletes the rows with these primary keys, as `deleteBy` does: no callbacks, and no error for
   * a key with no row. Resolves to the number of rows deleted.
   */
  delete: {
    <C extends QueryableClass>(this: C, keys: CompositeKeysFor<C>): Promise<number>;
    <C extends SingleKeyedClass>(this: C, ids: Keys): Promise<number>;
  };
  /**
   * Adds to number attributes in the rows with these primary keys, as a Relation's
   * `updateCounters` does, whatever the default scope: `Post.updateCounters(id, { viewCount: 1 })`.
   * Resolves to the number of rows.
   */
  updateCounters: {
    <C extends QueryableClass>(
      this: C,
      keys: CompositeKeysFor<C>,
      counters: Counters<InstanceType<C>>,
      options?: CounterOptions<InstanceType<C>>,
    ): Promise<number>;
    <C extends SingleKeyedClass>(
      this: C,
      ids: Keys,
      counters: Counters<InstanceType<C>>,
      options?: CounterOptions<InstanceType<C>>,
    ): Promise<number>;
  };
  /** `updateCounters` for one attribute, adding `by` (one by default): `{ by: 5, touch }`. */
  incrementCounter: CounterStatic;
  /** `updateCounters` for one attribute, taking `by` (one by default) away: `{ by: 5, touch }`. */
  decrementCounter: CounterStatic;
  /**
   * Sets the counter caches of the record with this primary key (#61) to how many records each
   * named hasMany has, counted in the same write: `Topic.resetCounters(id, "replies")`, or a
   * list of names, and `{ touch }`. A missing record is `RecordNotFound`, as `find`'s.
   */
  resetCounters: {
    <C extends QueryableClass>(
      this: C,
      key: CompositeKeyFor<C>,
      names: CollectionName<InstanceType<C>> | readonly CollectionName<InstanceType<C>>[],
      options?: CounterOptions<InstanceType<C>>,
    ): Promise<void>;
    <C extends SingleKeyedClass>(
      this: C,
      id: string | number,
      names: CollectionName<InstanceType<C>> | readonly CollectionName<InstanceType<C>>[],
      options?: CounterOptions<InstanceType<C>>,
    ): Promise<void>;
  };
}

/**
 * `Post.incrementCounter("viewCount", id, { by })`, typed for the class it's called on.
 * @unnamed
 */
type CounterStatic = {
  <C extends QueryableClass>(
    this: C,
    name: NumberAttributeKey<InstanceType<C>>,
    keys: CompositeKeysFor<C>,
    options?: { by?: number } & CounterOptions<InstanceType<C>>,
  ): Promise<number>;
  <C extends SingleKeyedClass>(
    this: C,
    name: NumberAttributeKey<InstanceType<C>>,
    ids: Keys,
    options?: { by?: number } & CounterOptions<InstanceType<C>>,
  ): Promise<number>;
};

/** `Model.destroy(ids)`, `Model.delete(ids)`, and the counter statics, on the current database. */
export function defineKeyedWrites(base: typeof Model): void {
  defineStatic(base, "destroy", async function (this: QueryableClass, ids: Keys) {
    const found: Model | Model[] = await this.all().find(ids as never);
    await destroyTogether(Array.isArray(found) ? found : [found], "destroy() needs its records");
    return found;
  });
  defineStatic(base, "delete", async function (this: QueryableClass, ids: Keys) {
    return withKeys(this.all(), ids, "delete").deleteAll();
  });
  defineStatic(
    base,
    "updateCounters",
    async function (
      this: QueryableClass,
      ids: Keys,
      counters: Counters<Model>,
      options?: CounterOptions<Model>,
    ) {
      return withKeys(this.unscoped(), ids, "updateCounters").updateCounters(counters, options);
    },
  );
  defineStatic(
    base,
    "resetCounters",
    async function (
      this: QueryableClass,
      id: string | number,
      names: string | readonly string[],
      { touch }: CounterOptions<Model> = {},
    ) {
      return resetCounters(this, id, names, touch);
    },
  );
  for (const [name, sign] of [
    ["incrementCounter", 1],
    ["decrementCounter", -1],
  ] as const) {
    defineStatic(
      base,
      name,
      async function (
        this: QueryableClass,
        attribute: string,
        ids: Keys,
        options: { by?: unknown } & CounterOptions<Model> = {},
      ) {
        const { by = 1, touch } = options;
        const counters = { [attribute]: sign * amount(by, name) } as never;
        return this.updateCounters(ids, counters, { touch });
      },
    );
  }
}

/** `relation`'s rows with these primary keys: one key or several, as `find` takes them. */
function withKeys<M extends Model>(relation: Scoped<M>, ids: Keys, method: string): Scoped<M> {
  const { model } = relation[queryOf];
  if (isComposite(model)) return relation[linkedToOwner](givenKeys(model, ids, method));
  // oxlint-disable-next-line arbor/stored-key-lookup -- the caller's ids, normalized as find's are
  return relation.where({ [singleKeyOf(model, method)]: ids } as never);
}
