// Reading D1's errors (constraint failures, a missing table, a query outside a request), and `NoSession`.
import {
  type ConstraintFailure,
  sqliteConstraintFailure,
  sqliteMissingTable,
} from "@forestfuture/arbor/adapter";
import { ArborError, NoDatabase } from "@forestfuture/arbor";

/** D1's error for a Session's bookmark it can't use, and the bookmark it repeats (#237). */
export const rejectedBookmark = /invalid commitToken bookmark provided: (.*)$/s;

/** Whether `error` is D1 rejecting the bookmark a Session started from. */
export function isRejectedBookmark(error: unknown): boolean {
  return error instanceof Error && rejectedBookmark.test(error.message);
}

/** What to read in `error`. A rejected bookmark repeats a request's text, so it says nothing. */
function messageOf(error: unknown): string {
  if (isRejectedBookmark(error)) return "";
  return error instanceof Error ? error.message : String(error);
}

/** What a D1 constraint failure says failed. Any other error, undefined. */
export function constraintFailure(error: unknown): ConstraintFailure | undefined {
  return sqliteConstraintFailure(messageOf(error));
}

/** The table D1's "no such table" names. Any other error, undefined. */
export function missingTable(error: unknown): string | undefined {
  return sqliteMissingTable(messageOf(error));
}

/**
 * Workers' refusal of a D1 call outside a request (a query at a module's top level), as a
 * `NoDatabase` saying where queries belong; any other error, undefined.
 */
export function outsideRequest(error: unknown): NoDatabase | undefined {
  if (!/within global scope/i.test(messageOf(error))) return undefined;
  return new NoDatabase(
    "Queries run during a request: Workers don't allow D1 calls at a module's top level. Move " +
      "the query into your fetch handler, or a function it calls",
    { cause: error },
  );
}

/** `bookmark()` was called on a Database opened without a `session`. */
export class NoSession extends ArborError {
  override name = "NoSession";
}
