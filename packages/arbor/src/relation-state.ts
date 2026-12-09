// What a Relation is made of, its type with its Model's scope methods, and the library's keys into it: its constructor's arguments, and its state for the modules that write through it, and what those writes take from it: its values for new rows, and whether its owner can have them.
import { assignedValues } from "./normalized-values.ts";
import { attributeFor, castInherited } from "./attribute.ts";
import { RecordNotSaved } from "./errors.ts";
import type { Executor } from "./executor.ts";
import type { Model, ModelClass } from "./model.ts";
import type { Relation } from "./relation.ts";
import type { CollectionWrite, OwnedCollection } from "./owned-collection.ts";
import { inheritedAttributes, type QueryDescription } from "./query.ts";

/** @internal The library's key for narrowing a Relation by its link to an association's owner (#350). */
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
  [K in keyof S]: S[K] extends (this: never, ...args: infer A) => unknown
    ? (...args: A) => Scoped<M, S>
    : never;
};

/** A Relation of Model records `M` with the Model's scope methods `S`. */
export type Scoped<M extends Model, S = {}> = [keyof S] extends [never]
  ? Relation<M, S>
  : Relation<M, S> & ScopeMethods<M, S>;

/** @internal What a Relation is made of, for the modules that write through it. */
export interface RelationState<M extends Model> {
  readonly executor: Executor;
  readonly model: ModelClass<M>;
  readonly query: QueryDescription;
  /** What a hasMany's owner already knows about it, or `unowned`. */
  readonly collection: OwnedCollection;
}

/** @internal What a Relation is made from; opaque outside the library. */
export interface RelationParts<M extends Model> {
  executor: Executor;
  model: ModelClass<M>;
  query?: QueryDescription;
  collection?: OwnedCollection;
}

/** @internal The Relation constructor's arguments, for the library's own `new`. */
export type RelationArgs<M extends Model> = [parts: RelationParts<M>];

/** @internal A built record's values: those to assign, and those it keeps as they are. */
export interface BuiltValues {
  /** `createWith`'s and the given ones, normalized as they're assigned. */
  readonly assigned: Record<string, unknown>;
  /** The conditions' equality values, normalized when they were written, and the owner's key. */
  readonly kept: Record<string, unknown>;
}

/**
 * @internal The values of a record built or created through `relation`, given `given`: its
 * conditions' equality values, then its `createWith` attributes, then the given ones, with its
 * owner's key over them all, set last: the owner's own, whatever the
 * conditions say, so a narrowed, merged or `or()`ed hasMany gives it too. Only the assigned ones
 * are normalized (#354): a condition's value already was, and the owner's key never is.
 */
export function builtRecordValues(
  relation: RelationState<Model>,
  given: Readonly<Record<string, unknown>>,
): BuiltValues {
  const { model, query, collection } = relation;
  const inherited = castInherited(model, inheritedAttributes(query.conditions), collection.link);
  const assigned = { ...query.createWith, ...given };
  const owners = ownersValues(relation);
  return {
    assigned: without(assigned, owners),
    kept: { ...without(inherited, assigned), ...owners },
  };
}

/** `values` without the names `others` has. */
function without(
  values: Readonly<Record<string, unknown>>,
  others: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(values).filter(([name]) => !Object.hasOwn(others, name)),
  );
}

/**
 * @internal The values of a row a bulk write (`insert`, `upsert` and their `All` forms) writes
 * through `relation`, given `given`: the given ones, then its conditions' equality values, then
 * its `createWith` attributes, then its owner's, so the scope's values go over each
 * row's (#470), where `build` and `create` take the given ones over them.
 */
export function bulkRowValues(
  relation: RelationState<Model>,
  given: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const { model, query, collection } = relation;
  // Normalized as assigned values are (#354); the conditions' values were when they were written.
  const inherited = castInherited(model, inheritedAttributes(query.conditions), collection.link);
  const created = assignedValues(model, query.createWith ?? {});
  return { ...assignedValues(model, given), ...inherited, ...created, ...ownersValues(relation) };
}

/**
 * @internal What a row built or inserted through `relation` takes from its owner over any
 * other value: the owner's key, and a polymorphic hasMany's type (#451); none without an owner,
 * or through another association.
 */
export function ownersValues({ model, collection }: RelationState<Model>): Record<string, unknown> {
  const { link } = collection;
  if (link?.ownersKey === undefined) return {};
  const type = link.type === undefined ? {} : { [link.type.attribute]: link.type.value };
  const key = attributeFor(model, link.attribute).keyFrom(
    link.ownersKey.value,
    link.ownersKey.attribute,
    link.association,
  );
  return { [link.attribute]: key, ...type };
}

/**
 * @internal Throws when records can't be created or inserted through `relation`:
 * `ReadonlyAssociation` where its collection refuses `write` (#434), or
 * `RecordNotSaved` for an owner with no key yet.
 */
export function requireSavedOwner(relation: RelationState<Model>, write: CollectionWrite): void {
  relation.collection.requireWritable?.(write);
  const reason = relation.collection.refusal;
  if (reason !== undefined) {
    throw new RecordNotSaved(`You cannot create a ${relation.model.name} here: ${reason}`);
  }
}
