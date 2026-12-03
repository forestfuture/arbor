// A MySQL migration's statements, split as the mysql client splits a file: at each `;` outside quotes and comments, or at the delimiter a `DELIMITER` line sets, so a trigger's `BEGIN … END` stays one statement.

/** A `DELIMITER` line, as the mysql client reads one: its new delimiter, to the line's end. */
const delimiterLine = /^[ \t]*delimiter[ \t]+(\S+)[ \t]*(?:\r?\n|$)/i;

/** Just past a quoted string or name starting at `index`: a doubled quote stays inside, and so does a backslash's escape in a string. */
function quoteEnd(sql: string, index: number): number {
  const quote = sql[index]!;
  let at = index + 1;
  while (at < sql.length) {
    if (sql[at] === "\\" && quote !== "`") at += 2;
    else if (sql[at] !== quote) at += 1;
    else if (sql[at + 1] === quote) at += 2;
    else return at + 1;
  }
  return sql.length;
}

/** Just past the end of the line at `index`, or the text's end. */
function lineEnd(sql: string, index: number): number {
  const end = sql.indexOf("\n", index);
  return end < 0 ? sql.length : end + 1;
}

/** Whether a `--` at `index` starts a comment: MySQL needs a space or a line's end after it. */
const isDashComment = (sql: string, index: number) =>
  sql.startsWith("--", index) && /^(?:\s|$)/.test(sql.slice(index + 2, index + 3));

/**
 * Where the quoted text or comment starting at `index` ends, or `index` when none starts there; for
 * an executable comment, where its opening ends.
 */
export function skippedEnd(sql: string, index: number): number {
  const char = sql[index];
  if (char === "'" || char === '"' || char === "`") return quoteEnd(sql, index);
  if (char === "#" || isDashComment(sql, index)) return lineEnd(sql, index);
  // An executable comment (`/*!50003 CREATE*/`) is code the server runs: only its opening is skipped.
  const executable = /^\/\*!\d*/.exec(sql.slice(index, index + 9));
  if (executable !== null) return index + executable[0].length;
  if (sql.startsWith("/*", index)) {
    const end = sql.indexOf("*/", index + 2);
    return end < 0 ? sql.length : end + 2;
  }
  return index;
}

/** Whether a statement has anything but comments and space in it. */
function hasCode(statement: string): boolean {
  for (let index = 0; index < statement.length;) {
    const end = skippedEnd(statement, index);
    if (end > index && !/['"`]/.test(statement[index]!)) index = end;
    else if (/\s/.test(statement[index]!)) index += 1;
    else return true;
  }
  return false;
}

/** Splits a migration into its statements, trimmed, leaving out the empty ones and `DELIMITER` lines. */
export function statementsOf(sql: string): string[] {
  const statements: string[] = [];
  let delimiter = ";";
  let start = 0;
  let index = 0;
  const end = (until: number, next: number) => {
    statements.push(sql.slice(start, until).trim());
    start = next;
    index = next;
  };
  while (index < sql.length) {
    const atLineStart = index === 0 || sql[index - 1] === "\n";
    const line =
      atLineStart && !hasCode(sql.slice(start, index))
        ? delimiterLine.exec(sql.slice(index))
        : null;
    if (line !== null) {
      delimiter = line[1]!;
      end(start, index + line[0].length);
      continue;
    }
    const skipped = skippedEnd(sql, index);
    if (skipped > index) index = skipped;
    else if (sql.startsWith(delimiter, index)) end(index, index + delimiter.length);
    else index += 1;
  }
  end(sql.length, sql.length);
  return statements.filter(hasCode);
}
