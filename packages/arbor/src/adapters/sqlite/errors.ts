// Reading SQLite's errors on the /sqlite entry: constraint failures and a missing table, by the messages every SQLite driver gives.
import {
  type ConstraintFailure,
  sqliteConstraintFailure,
  sqliteMissingTable,
} from "@forestfuture/arbor/adapter";

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What a SQLite constraint failure says failed. Any other error, undefined. */
export function constraintFailure(error: unknown): ConstraintFailure | undefined {
  return sqliteConstraintFailure(messageOf(error));
}

/** The table SQLite's "no such table" names. Any other error, undefined. */
export function missingTable(error: unknown): string | undefined {
  return sqliteMissingTable(messageOf(error));
}
