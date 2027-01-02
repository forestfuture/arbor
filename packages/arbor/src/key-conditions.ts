// Conditions on a Model's primary key that name several rows, for a key of one attribute or of several (#650): one of these keys.
import { attributeFor } from "./attribute.ts";
import type { ModelClass } from "./model.ts";
import {
  givenTuples,
  isComposite,
  keyFrom,
  keyNames,
  keyValues,
  singleKeyOf,
} from "./primary-key.ts";
import { AmongRows, type Condition } from "./query.ts";

/** The rows with the composite keys a caller `gave` to `method`, one or several, as `find` takes them. */
export function givenKeys(model: ModelClass, gave: unknown, method: string): Condition {
  return amongKeys(model, normalizedKeys(model, givenTuples(model, [gave], method).keys));
}

/** `keys`, each of their values cast to its attribute's type as a condition's is, and normalized (#354). */
export function normalizedKeys(model: ModelClass, keys: readonly unknown[]): unknown[] {
  return keys.map((key) => {
    const values = keyValues(model, key);
    const given = new Map(keyNames(model).map((name, index) => [name, values[index]]));
    return keyFrom(model, (name) => attributeFor(model, name).normalizedCondition(given.get(name)));
  });
}

/** The rows whose primary key is one of `keys`, each a list of its values for a composite key. */
export function amongKeys(model: ModelClass, keys: readonly unknown[]): Condition {
  return isComposite(model)
    ? new AmongRows(keyNames(model), keys as readonly (readonly unknown[])[])
    : { [singleKeyOf(model, "a list of keys")]: keys };
}
