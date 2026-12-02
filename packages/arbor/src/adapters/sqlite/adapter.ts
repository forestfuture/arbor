// The /sqlite adapter: what the core needs from SQLite outside Workers besides sending statements.
import { ArborError } from "@forestfuture/arbor";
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

/** The driver each binding's schema names, when it names one: one per binding, since it's one file. */
const drivers = new Map<string, SqliteDriverName>();

/** Records `driver` for `binding`, refusing a second driver for the same binding. */
function nameDriver(binding: string, driver: SqliteDriverName): void {
  const named = drivers.get(binding);
  if (named !== undefined && named !== driver) {
    throw new ArborError(
      `The binding ${binding} names two SQLite drivers, ${named} and ${driver}; name one in every schema`,
    );
  }
  drivers.set(binding, driver);
}

const driverOf = (binding: string | undefined) =>
  (binding === undefined ? undefined : drivers.get(binding)) ?? "node:sqlite";

/**
 * The SQLite database a generated schema's Models query:
 * `adapter: sqlite({ binding: "DATABASE_URL", driver: "better-sqlite3" })`. Its file opens with
 * `driver`, node:sqlite unless a schema on the same binding names better-sqlite3.
 */
export function sqlite({
  binding,
  driver,
}: {
  binding: string;
  driver?: SqliteDriverName;
}): SchemaAdapter {
  if (driver !== undefined) nameDriver(binding, driver);
  return { adapter: sqliteAdapter, binding };
}
