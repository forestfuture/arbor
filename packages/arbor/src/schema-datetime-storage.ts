// How a generated schema's database keeps its datetimes (#915): the Unix time a bare Date in a fragment of one of its Models binds as.
import { ancestors } from "./ancestors.ts";
import { type EpochStorage, epochStorages } from "./epoch-storage.ts";

/**
 * The `datetimeStorage` of the generated schema a Model's base holds: the Unix time a bare `Date`
 * in its fragments binds as. Undefined for ISO text, and for a Model declared by hand.
 */
export function schemaDatetimeStorage(model: object): EpochStorage | undefined {
  const holder = ancestors(model).find((each) => Object.hasOwn(each, "schema")) as
    | { schema?: { datetimeStorage?: unknown } }
    | undefined;
  const storage = holder?.schema?.datetimeStorage;
  return (epochStorages as readonly unknown[]).includes(storage)
    ? (storage as EpochStorage)
    : undefined;
}
