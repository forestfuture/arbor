// The types of a primary key's values as `find` and the writes by key take them: a string or a number, or for a composite key (#650), a list with one for each of its attributes.
import type { Model } from "./model.ts";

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

/** One of a primary key's values. */
type KeyValue = string | number;

/**
 * A composite primary key as `find` takes it, for records `M` with scopes `S`: a list of its
 * values, in the order the Model lists its attributes. `never` for a key of one attribute.
 * @unnamed
 */
export type CompositeKeyOf<M, S = {}> = M extends {
  readonly [compositeKey]: infer K extends readonly string[];
}
  ? { readonly [I in keyof K]: KeyValue }
  : S extends { readonly [compositeKey]: infer K extends readonly string[] }
    ? { readonly [I in keyof K]: KeyValue }
    : never;

/**
 * Each record's primary key, as `ids()` gives it.
 * @unnamed
 */
export type IdOf<M, S = {}> = [CompositeKeyOf<M, S>] extends [never]
  ? KeyValue
  : CompositeKeyOf<M, S>;
