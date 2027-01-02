// Conditions on a Model's primary key that name several rows, for a key of one attribute or of several (#650): one of these keys.
import type { ModelClass } from "./model.ts";
import { isComposite, keyNames, singleKeyOf } from "./primary-key.ts";
import { AmongRows, type Condition } from "./query.ts";

/** The rows whose primary key is one of `keys`, each a list of its values for a composite key. */
export function amongKeys(model: ModelClass, keys: readonly unknown[]): Condition {
  return isComposite(model)
    ? new AmongRows(keyNames(model), keys as readonly (readonly unknown[])[])
    : { [singleKeyOf(model, "a list of keys")]: keys };
}
