// Walking a class's prototype chain: what inherited declarations and table names read, and the class holding a Model's generated schema.
import type { DatabaseSchema } from "./generated-model.ts";

/**
 * A class that sets its own `schema`, as the app's base class does with its generated schema.
 * Undefined when the class sets it so, holding no schema.
 */
export interface SchemaHolder {
  readonly schema?: DatabaseSchema;
}
/** A class and every class (and object) it extends, nearest first. */
export function ancestors(model: object): object[] {
  const chain: object[] = [];
  for (
    let current: object | null = model;
    current !== null;
    current = Object.getPrototypeOf(current)
  ) {
    chain.push(current);
  }
  return chain;
}

/**
 * How `model`, or the nearest class it extends below `root`, declares the static `name`: its
 * property descriptor, read without calling a getter, or undefined when none does.
 */
export function staticBelow(
  model: object,
  root: object,
  name: string,
): PropertyDescriptor | undefined {
  for (const each of ancestors(model)) {
    if (each === root) return undefined;
    const declared = Object.getOwnPropertyDescriptor(each, name);
    if (declared !== undefined) return declared;
  }
  return undefined;
}

/** Whether `each` sets its own `schema`, rather than inheriting one. */
export function isSchemaHolder(each: object): each is SchemaHolder {
  return Object.hasOwn(each, "schema");
}

/**
 * The class that sets the `schema` `model` is built on: `model` itself, or the nearest class it
 * extends that sets its own. Undefined when no class in the chain sets one, and a holder's
 * `schema` is undefined when it sets it so. The type is loose: it says
 * the holder is `model`'s own type, though a class `model` extends isn't strictly one, so a
 * Model class's caller gets a Model class back without a cast.
 */
export function schemaHolder<M extends object>(model: M): (M & SchemaHolder) | undefined {
  return ancestors(model).find(isSchemaHolder) as (M & SchemaHolder) | undefined;
}
