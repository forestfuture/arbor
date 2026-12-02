// Reading SQLite's errors by their message, the same on every SQLite driver and on D1: which constraint failed, and which table is missing.
import type { ConstraintFailure } from "../../adapter.ts";

/** SQLite's constraint messages, e.g. "UNIQUE constraint failed: users.email". */
const KINDS: readonly (readonly [pattern: RegExp, kind: ConstraintFailure["kind"]])[] = [
  [/UNIQUE constraint failed: ([^:]+)/, "unique"],
  [/NOT NULL constraint failed: ([^:]+)/, "notNull"],
  [/FOREIGN KEY constraint failed/, "foreignKey"],
  [/CHECK constraint failed/, "check"],
];

/** What SQLite's message names: "users.email, users.role" → users, [email, role]. */
function namedIn(list: string | undefined): Pick<ConstraintFailure, "table" | "columns"> {
  const entries = (list ?? "").split(",").map((entry) => entry.trim().split("."));
  const table = entries[0]?.length === 2 ? entries[0][0] : undefined;
  const columns = entries.filter(([name]) => name === table).map(([, column]) => column!);
  return { table, columns };
}

/** What a SQLite constraint failure's `message` says failed, or undefined for any other message. */
export function sqliteConstraintFailure(message: string): ConstraintFailure | undefined {
  for (const [pattern, kind] of KINDS) {
    const match = pattern.exec(message);
    if (match !== null) return { kind, ...namedIn(match[1]) };
  }
  return undefined;
}

/** The table SQLite's "no such table" `message` names, or undefined for any other message. */
export function sqliteMissingTable(message: string): string | undefined {
  return /no such table: ([^\s:]+)/.exec(message)?.[1];
}
