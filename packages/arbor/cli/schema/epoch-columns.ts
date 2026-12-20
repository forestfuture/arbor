// The INTEGER timestamps a database's `datetimeStorage` reads as Unix times (#915): each `…_at` column read as an integer.
import type { GeneratedTable, SchemaResult, Spec } from "../adapter.ts";
import type { EpochStorage } from "../../src/epoch-storage.ts";
import { datetimeStorageOf } from "../project/datetime-storage.ts";
import { underscore } from "../../src/naming.ts";

/**
 * Whether an attribute is a timestamp kept as an integer: an integer named `…_at`, by its words so
 * `createdAt` is one too, that isn't the table's key.
 */
function isIntegerTimestamp(table: GeneratedTable, attribute: string, spec: Spec): boolean {
  if (spec.type !== "integer" || attribute === table.primaryKey) return false;
  return underscore(spec.column ?? underscore(attribute)).endsWith("_at");
}

/** An integer timestamp's spec as a datetime kept as `storage`; its number default stays with the database. */
function asUnixTime(spec: Spec, storage: EpochStorage): Spec {
  const { default: _numberDefault, ...rest } = spec;
  return { ...rest, type: "datetime", storage };
}

function withStorage(table: GeneratedTable, storage: EpochStorage): GeneratedTable {
  const attributes = Object.fromEntries(
    Object.entries(table.attributes).map(([attribute, spec]) => [
      attribute,
      isIntegerTimestamp(table, attribute, spec) ? asUnixTime(spec, storage) : spec,
    ]),
  );
  return { ...table, attributes };
}

/**
 * A database's tables as read, with its integer timestamps read as Unix times when its entry's
 * `datetimeStorage` says so; as they were when it doesn't.
 */
export function withDatetimeStorage(
  result: SchemaResult,
  entry: Record<string, unknown>,
): SchemaResult {
  const storage = datetimeStorageOf(entry);
  if (!result.ok || storage === undefined) return result;
  return { ...result, tables: result.tables.map((table) => withStorage(table, storage)) };
}
