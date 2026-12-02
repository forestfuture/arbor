// The /sqlite adapter: what the core needs from SQLite outside Workers besides sending statements.
import { type Adapter, type SchemaAdapter, SqliteWriter } from "@forestfuture/arbor/adapter";
import { sqliteLookup } from "./current-database.ts";
import { constraintFailure, missingTable } from "./errors.ts";

export const sqliteAdapter: Adapter = {
  name: "SQLite",
  writer: new SqliteWriter(),
  // SQLite's SQLITE_MAX_VARIABLE_NUMBER since 3.32.
  maxBoundValues: 32_766,
  constraintFailure,
  missingTable,
  refusal: () => undefined,
  databaseFor: (binding, requested) => sqliteLookup.databaseFor(binding, requested),
};

/** The SQLite database a generated schema's Models query: `adapter: sqlite({ binding: "DATABASE_URL" })`. */
export function sqlite({ binding }: { binding: string }): SchemaAdapter {
  return { adapter: sqliteAdapter, binding };
}
