// The /mysql adapter: what the core needs from MySQL besides sending statements.
import { type Adapter, MysqlWriter, type SchemaAdapter } from "@forestfuture/arbor/adapter";
import { mysqlLookup } from "./current-database.ts";
import { constraintFailure, missingTable } from "./errors.ts";
import { mysqlWriter } from "./writers.ts";

export const mysqlAdapter: Adapter = {
  name: "MySQL",
  writer: mysqlWriter,
  // The protocol counts a prepared statement's values in 16 bits; values escaped into a query's
  // text have no such count, but the same cap keeps a statement's size in bounds.
  maxBoundValues: 65_535,
  datetimeText: MysqlWriter.datetimeText,
  realsInJson: MysqlWriter.realsInJson,
  constraintFailure,
  missingTable,
  refusal: () => undefined,
  databaseFor: (binding, requested) => mysqlLookup.databaseFor(binding, requested),
};

/** The MySQL database a generated schema's Models query: `adapter: mysql({ binding: "DATABASE_URL" })`. */
export function mysql({ binding }: { binding: string }): SchemaAdapter {
  return { adapter: mysqlAdapter, binding };
}
