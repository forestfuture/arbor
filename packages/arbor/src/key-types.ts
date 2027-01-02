// The types of a primary key's values as `find` and the writes by key take them: a string or a number, or for a composite key (#650), a list with one for each of its attributes.
import type { AttributesOf, Model, ModelClass, QueryableClass, ScopesOf } from "./model.ts";

/** Type-only key carrying the attributes of a composite primary key, in order; never set at runtime. */
declare const compositeKey: unique symbol;

/**
 * What a generated declaration adds to the records of a Model whose key is the attributes `K`:
 * nothing for a key of one attribute.
 * @unnamed
 */
export type KeyBrand<K> = K extends readonly string[] ? { readonly [compositeKey]: K } : {};

/**
 * A Model's composite key among its scopes `S`, where its class declares `static primaryKey`
 * itself, so its Relations know it too.
 * @unnamed
 */
export type DeclaredKey<C> = [C] extends [never]
  ? {}
  : C extends { readonly primaryKey: infer K extends readonly string[] }
    ? { readonly [compositeKey]: K }
    : {};

/**
 * A record of a Model whose generated key is one attribute, or whose class declares its key.
 * @unnamed
 */
export type SingleKeyed = Model & { readonly [compositeKey]?: undefined };

/**
 * A Relation of records whose key is one attribute: what `find(1)` and `find(1, 2)` are called on.
 * @unnamed
 */
export interface RelationOfSingleKeyed {
  toArray(): Promise<SingleKeyed[]>;
}

/**
 * The attributes of a composite key, for records `M` with scopes `S`; `never` for a key of one.
 * @unnamed
 */
type KeyNames<M, S> = M extends { readonly [compositeKey]: infer K extends readonly string[] }
  ? K
  : S extends { readonly [compositeKey]: infer K extends readonly string[] }
    ? K
    : never;

/** The type of records `M`'s attribute `K`, without the `null` a primary key never holds. */
type KeyAttribute<M, K> = K extends keyof AttributesOf<M> ? NonNullable<AttributesOf<M>[K]> : never;

/** Each of the key attributes `K`'s values as `find` takes it: its own type, or what's cast to it. */
type GivenValues<M, K extends readonly string[]> = {
  readonly [I in keyof K]: KeyAttribute<M, K[I]> | string | number;
};

/** Each of the key attributes `K`'s values. */
type KeyValues<M, K extends readonly string[]> = {
  -readonly [I in keyof K]: KeyAttribute<M, K[I]>;
};

/**
 * A composite primary key as `find` takes it, for records `M` with scopes `S`: a list with each
 * attribute's value, or a string or a number cast to it, in the order the Model lists them.
 * `never` for a key of one attribute.
 * @unnamed
 */
export type CompositeKeyOf<M, S = {}> = [KeyNames<M, S>] extends [never]
  ? never
  : GivenValues<M, KeyNames<M, S>>;

/**
 * One primary key as a batch's `start` and `finish` take it.
 * @unnamed
 */
export type OneKey<M, S = {}> = [KeyNames<M, S>] extends [never]
  ? string | number
  : GivenValues<M, KeyNames<M, S>>;

/**
 * A record's primary key as `ids()` gives it: a list of its attributes' values for a composite key.
 * @unnamed
 */
export type IdOf<M, S = {}> = [KeyNames<M, S>] extends [never]
  ? string | number
  : KeyValues<M, KeyNames<M, S>>;

/**
 * A Model class's composite primary key (#650), as its finders and writes by key take it.
 * @unnamed
 */
export type CompositeKeyFor<C extends ModelClass> = CompositeKeyOf<InstanceType<C>, ScopesOf<C>>;

/**
 * A Model class whose key is one attribute.
 * @unnamed
 */
export type SingleKeyedClass = QueryableClass<SingleKeyed>;
