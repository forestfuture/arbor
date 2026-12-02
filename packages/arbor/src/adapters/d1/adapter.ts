// The D1 adapter: what the core needs from D1 besides sending statements.
import { type Adapter, type SchemaAdapter, SqliteWriter } from "@forestfuture/arbor/adapter";
import { d1Lookup } from "./current-binding.ts";
import { constraintFailure, missingTable, outsideRequest } from "./errors.ts";

export const d1Adapter: Adapter = {
  name: "D1",
  writer: new SqliteWriter(),
  maxBoundValues: 100,
  // D1 caps a string or BLOB at 2,000,000 bytes, a bound one too (#392).
  maxValueBytes: 2_000_000,
  constraintFailure,
  missingTable,
  refusal: outsideRequest,
  databaseFor: (binding, requested) => d1Lookup.databaseFor(binding, requested),
};

/** The D1 database a generated schema's Models query: `adapter: d1({ binding: "DB" })`. */
export function d1({ binding }: { binding: string }): SchemaAdapter {
  return { adapter: d1Adapter, binding };
}
