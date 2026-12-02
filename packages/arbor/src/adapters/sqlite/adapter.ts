// The /sqlite adapter: what the core needs from SQLite outside Workers besides sending statements.
import { type Adapter, type SchemaAdapter, SqliteWriter } from "@forestfuture/arbor/adapter";
import { sqliteLookup } from "./current-database.ts";
import type { SqliteDriverName } from "./handle.ts";
import { constraintFailure, missingTable } from "./errors.ts";

export const sqliteAdapter: Adapter = {
  name: "SQLite",
  writer: new SqliteWriter(),
  // SQLite's SQLITE_MAX_VARIABLE_NUMBER since 3.32.
  maxBoundValues: 32_766,
  constraintFailure,
  missingTable,
  refusal: () => undefined,
  databaseFor: (binding, requested) =>
    sqliteLookup(driverOf(binding)).databaseFor(binding, requested),
};

/** The driver each binding's schema names, when it names one. */
const drivers = new Map<string, SqliteDriverName>();

const driverOf = (binding: string | undefined) =>
  (binding === undefined ? undefined : drivers.get(binding)) ?? "node:sqlite";

/**
 * The SQLite database a generated schema's Models query:
 * `adapter: sqlite({ binding: "DATABASE_URL", driver: "better-sqlite3" })`. Its file opens with
 * `driver`, node:sqlite by default.
 */
export function sqlite({
  binding,
  driver = "node:sqlite",
}: {
  binding: string;
  driver?: SqliteDriverName;
}): SchemaAdapter {
  drivers.set(binding, driver);
  return { adapter: sqliteAdapter, binding };
}
