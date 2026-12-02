// Finds a migration's own transaction control (BEGIN, COMMIT, END, ROLLBACK), which would end the transaction the command runs it in; a trigger's `BEGIN … END` isn't one.

/** Where a `--` comment starting at `index` ends: at the end of its line. */
function lineEnd(sql: string, index: number): number {
  const end = sql.indexOf("\n", index);
  return end < 0 ? sql.length : end;
}

/** Where a `/* … *\/` comment starting at `index` ends. */
function blockEnd(sql: string, index: number): number {
  const end = sql.indexOf("*/", index + 2);
  return end < 0 ? sql.length : end + 2;
}

/** Just past a quoted string or name starting at `index`, closed by `close`; a doubled quote stays inside. */
function quoteEnd(sql: string, index: number, close: string): number {
  let at = index + 1;
  while (at < sql.length) {
    if (sql[at] !== close) at += 1;
    else if (close !== "]" && sql[at + 1] === close) at += 2;
    else return at + 1;
  }
  return sql.length;
}

/** The character that closes each quote SQLite reads: strings, and names in each of its three styles. */
const closing: Readonly<Record<string, string>> = { "'": "'", '"': '"', "`": "`", "[": "]" };

/** Where the quoted or commented text starting at `index` ends, or `index` when none starts there. */
function skipped(sql: string, index: number): number {
  if (sql.startsWith("--", index)) return lineEnd(sql, index);
  if (sql.startsWith("/*", index)) return blockEnd(sql, index);
  const close = closing[sql[index]!];
  return close === undefined ? index : quoteEnd(sql, index, close);
}

/** The SQL with what can't start a statement blanked out: strings, quoted names, comments. */
function blanked(sql: string): string {
  let out = "";
  let index = 0;
  while (index < sql.length) {
    const end = skipped(sql, index);
    out += end > index ? " " : sql[index];
    index = Math.max(end, index + 1);
  }
  return out;
}

/** A statement that starts, ends or aborts a transaction; a savepoint nests inside one, so it's left out. */
const control = /^(begin|commit|end|rollback(?!\s+(?:transaction\s+)?to\b))\b(\s+transaction\b)?/i;

/** A statement that makes a trigger, whose body runs from its `BEGIN` to its own `END`. */
const trigger = /^create\s+(?:temp\s+|temporary\s+)?trigger\b/i;

/** Each statement's text, trimmed, with a trigger's body kept inside the statement that makes it. */
function statements(sql: string): string[] {
  const found: string[] = [];
  let inTrigger = false;
  for (const piece of blanked(sql)
    .split(";")
    .map((each) => each.trim())) {
    if (inTrigger) inTrigger = !/^end$/i.test(piece);
    else {
      found.push(piece);
      inTrigger = trigger.test(piece);
    }
  }
  return found;
}

/**
 * The first statement in a migration that would start or end a transaction (`BEGIN`, `COMMIT`,
 * `END`, `ROLLBACK`), as its keywords; undefined when there's none. Words in strings, quoted
 * names, comments and a trigger's body don't count.
 */
export function transactionControl(sql: string): string | undefined {
  for (const statement of statements(sql)) {
    const found = control.exec(statement);
    if (found !== null) return found[0].toUpperCase().replaceAll(/\s+/g, " ");
  }
  return undefined;
}

/** Why `migrate` won't take these migrations, if it won't. */
export function ownTransactions(
  migrations: readonly { file: string; sql: string }[],
): string | undefined {
  for (const { file, sql } of migrations) {
    const found = transactionControl(sql);
    if (found !== undefined) {
      return `${file} has its own ${found}; leave out BEGIN, COMMIT and ROLLBACK, since migrate runs each migration in a transaction of its own`;
    }
  }
  return undefined;
}
