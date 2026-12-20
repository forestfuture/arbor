// A database's `datetimeStorage` (#915): its datetimes kept as Unix times, checked and read from its entry.
import type { CliAdapter, ProjectDatabases } from "../adapter.ts";
import { type EpochStorage, epochStorages } from "../../src/epoch-storage.ts";
import { listed } from "./names.ts";

const isEpochStorage = (value: unknown): value is EpochStorage =>
  (epochStorages as readonly unknown[]).includes(value);

/** What's wrong with a database's `datetimeStorage` value, if anything. */
export function datetimeStorageError(
  binding: string,
  entry: Record<string, unknown>,
): string | undefined {
  const value = entry["datetimeStorage"];
  if (value === undefined || isEpochStorage(value)) return undefined;
  const storages = epochStorages.map((storage) => JSON.stringify(storage));
  return `databases.${binding}.datetimeStorage isn't ${listed(storages)}`;
}

/**
 * The first database whose entry sets a `datetimeStorage` its adapter doesn't read, as a message:
 * an adapter whose database keeps a datetime in a timestamp type of its own.
 */
export function unreadDatetimeStorage(
  project: ProjectDatabases,
  plugins: readonly Pick<CliAdapter, "name" | "readsDatetimeStorage">[],
): string | undefined {
  for (const [binding, entry] of Object.entries(project.databases)) {
    const plugin = plugins.find(({ name }) => name === entry["adapter"]);
    if (entry["datetimeStorage"] === undefined || plugin?.readsDatetimeStorage) continue;
    return (
      `databases.${binding} has a datetimeStorage, which ${String(entry["adapter"])} doesn't ` +
      `read: it keeps a datetime in a timestamp type of its own`
    );
  }
  return undefined;
}

/** How a database keeps its datetimes, from its entry: a Unix time, or undefined for ISO text. */
export function datetimeStorageOf(entry: Record<string, unknown>): EpochStorage | undefined {
  const value = entry["datetimeStorage"];
  return isEpochStorage(value) ? value : undefined;
}
