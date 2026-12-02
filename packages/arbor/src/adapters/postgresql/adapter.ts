// The PostgreSQL adapter: what the core needs from Postgres besides sending statements.
import { type Adapter, PostgresWriter, type SchemaAdapter } from "@forestfuture/arbor/adapter";
import { pgLookup } from "./current-database.ts";
import { constraintFailure, missingTable } from "./errors.ts";

export const pgAdapter: Adapter = {
  name: "Postgres",
  writer: new PostgresWriter(),
  // The protocol counts a statement's bound values in 16 bits.
  maxBoundValues: 65_535,
  constraintFailure,
  missingTable,
  refusal: () => undefined,
  databaseFor: (binding, requested) => pgLookup.databaseFor(binding, requested),
};

/** The Postgres database a generated schema's Models query: `adapter: postgresql({ binding: "HYPERDRIVE" })`. */
export function postgresql({ binding }: { binding: string }): SchemaAdapter {
  return { adapter: pgAdapter, binding };
}
