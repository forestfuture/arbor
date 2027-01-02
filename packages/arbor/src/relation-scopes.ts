// A Relation's scopes, typed with its Model's scope methods, and the library's internal keys into a Relation.
import type { Model } from "./model.ts";
import type { Relation } from "./relation.ts";

/**
 * @internal The library's key for narrowing a Relation by what no rewrite drops: its link to an
 * association's owner (#350), or the composite keys a write is given (#650).
 */
export const linkedToOwner = Symbol("linkedToOwner");

/** @internal The library's key for making a hasMany Relation of an owner. */
export const ofOwner = Symbol("ofOwner");

/** @internal The library's key for running a scope on a Relation. */
export const applyScope = Symbol("applyScope");

/** A scope: receives the current Relation and its arguments, and returns a changed Relation. */
// oxlint-disable-next-line typescript/no-explicit-any -- scope arguments are the scope's own business
export type Scope<M extends Model> = (relation: Relation<M>, ...args: any[]) => Relation<M>;

/** The scope methods a Model's scopes `S` add to its Relations: `active()`, `createdAfter(date)`. */
export type ScopeMethods<M extends Model, S> = {
  [K in keyof S as K extends string ? K : never]: S[K] extends (
    this: never,
    ...args: infer A
  ) => unknown
    ? (...args: A) => Scoped<M, S>
    : never;
};

/** A Relation of Model records `M` with the Model's scope methods `S`. */
export type Scoped<M extends Model, S = {}> = [keyof S] extends [never]
  ? Relation<M, S>
  : Relation<M, S> & ScopeMethods<M, S>;
