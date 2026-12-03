// Finds a MySQL migration's own transaction control (BEGIN, START TRANSACTION, COMMIT, ROLLBACK), which would end the transaction the command runs it in; a trigger's or a procedure's `BEGIN … END` isn't one.
import { blanked } from "@forestfuture/arbor/cli";
import { skippedEnd, statementsOf } from "./statements.ts";

/**
 * A statement that starts or ends a transaction; a savepoint nests inside one, and MariaDB's
 * `BEGIN NOT ATOMIC` starts a block, not a transaction, so they're left out.
 */
const control =
  /^(begin(?!\s+not\s+atomic\b)(?:\s+work)?|start\s+transaction|commit|rollback(?!\s+(?:work\s+)?to\b))\b/i;

/**
 * The first statement in a migration that would start or end a transaction, as its keywords;
 * undefined when there's none. Words in strings, quoted names, comments and the bodies a
 * `DELIMITER` keeps whole don't count.
 */
export function transactionControl(sql: string): string | undefined {
  for (const statement of statementsOf(sql)) {
    const found = control.exec(blanked(statement, skippedEnd).trim())?.[1];
    if (found !== undefined) return found.toUpperCase().replaceAll(/\s+/g, " ");
  }
  return undefined;
}
