// A database's `datetimeStorage` (#915): its datetimes kept as Unix times, checked and read from its entry.
import { type EpochStorage, epochStorages } from "../../src/epoch-storage.ts";
import { listed } from "./names.ts";

/** The adapters that read the setting: SQLite's, whose datetimes have no column type of their own. */
const readers: readonly string[] = ["d1", "sqlite"];

const isEpochStorage = (value: unknown): value is EpochStorage =>
  (epochStorages as readonly unknown[]).includes(value);

/** What's wrong with a database's `datetimeStorage`, if anything; its `adapter` is checked first. */
export function datetimeStorageError(
  binding: string,
  entry: Record<string, unknown>,
): string | undefined {
  const value = entry["datetimeStorage"];
  if (value === undefined) return undefined;
  const adapter = entry["adapter"] as string;
  if (!readers.includes(adapter)) {
    return (
      `databases.${binding} has a datetimeStorage, which only ${listed(readers, "and")} read: ` +
      `${adapter} keeps a datetime in a timestamp type of its own`
    );
  }
  if (isEpochStorage(value)) return undefined;
  const storages = epochStorages.map((storage) => JSON.stringify(storage));
  return `databases.${binding}.datetimeStorage isn't ${listed(storages)}`;
}

/** How a database keeps its datetimes, from its entry: a Unix time, or undefined for ISO text. */
export function datetimeStorageOf(entry: Record<string, unknown>): EpochStorage | undefined {
  const value = entry["datetimeStorage"];
  return isEpochStorage(value) ? value : undefined;
}
