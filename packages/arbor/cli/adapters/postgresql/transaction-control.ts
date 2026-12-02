// Finds a PostgreSQL migration's own transaction control (BEGIN, COMMIT, ROLLBACK, …), which would end the transaction the command runs it in.
import { blanked } from "@forestfuture/arbor/cli";

/** Just past a quoted string or name starting at `index`: `''` doubles a quote, and `E'…'` escapes. */
function quoteEnd(sql: string, index: number, escapes: boolean): number {
  const quote = sql[index]!;
  let at = index + 1;
  while (at < sql.length) {
    if (escapes && sql[at] === "\\") at += 2;
    else if (sql[at] !== quote) at += 1;
    else if (sql[at + 1] === quote) at += 2;
    else return at + 1;
  }
  return sql.length;
}

/** Just past a dollar-quoted body (`$$ … $$`, `$body$ … $body$`) starting at `index`, if one does. */
function dollarEnd(sql: string, index: number): number {
  const tag = /^\$(?:[A-Za-z_]\w*)?\$/.exec(sql.slice(index))?.[0];
  if (tag === undefined) return index;
  const end = sql.indexOf(tag, index + tag.length);
  return end < 0 ? sql.length : end + tag.length;
}

/** Whether a string starting at `index` is an escape string (`E'…'`). */
const isEscapeString = (sql: string, index: number) =>
  /[eE]/.test(sql[index - 1] ?? "") && !/\w/.test(sql[index - 2] ?? "");

/** Where the quoted text or body starting at `index` ends, or `index` when none starts there. */
function quotedEnd(sql: string, index: number): number {
  const char = sql[index];
  if (char === "'") return quoteEnd(sql, index, isEscapeString(sql, index));
  if (char === '"') return quoteEnd(sql, index, false);
  return char === "$" ? dollarEnd(sql, index) : index;
}

/** A statement that starts, ends or aborts a transaction; a savepoint nests inside one, so it's left out. */
const control =
  /^(begin|start\s+transaction|commit|end|abort|prepare\s+transaction|rollback(?!\s+(?:work\s+|transaction\s+)?to\b))\b/i;

/**
 * The first statement in a migration that would start or end a transaction (`BEGIN`, `COMMIT`,
 * `ROLLBACK`, …), as its keywords; undefined when there's none. Words in strings, quoted names,
 * comments and function bodies (a plpgsql `BEGIN … END`) don't count.
 */
export function transactionControl(sql: string): string | undefined {
  for (const statement of blanked(sql, quotedEnd).split(";")) {
    const found = control.exec(statement.trim())?.[1];
    if (found !== undefined) return found.toUpperCase().replaceAll(/\s+/g, " ");
  }
  return undefined;
}
