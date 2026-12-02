// What finds a migration's own transaction control on every family: its SQL with comments and quoted text blanked out, and the refusal `migrate` gives for a statement that would end the transaction the command runs the migration in.

/** Where a comment starting at `index` ends (a `--` one at its line's end), or `index` when none starts there. */
function commentEnd(sql: string, index: number): number {
  if (sql.startsWith("--", index)) {
    const end = sql.indexOf("\n", index);
    return end < 0 ? sql.length : end;
  }
  if (sql.startsWith("/*", index)) {
    const end = sql.indexOf("*/", index + 2);
    return end < 0 ? sql.length : end + 2;
  }
  return index;
}

/**
 * The SQL with what can't start a statement blanked out: comments, and the quoted text
 * `quotedEnd` finds, given where it ends (or `index`, when none starts there).
 */
export function blanked(sql: string, quotedEnd: (sql: string, index: number) => number): string {
  let out = "";
  let index = 0;
  while (index < sql.length) {
    const comment = commentEnd(sql, index);
    const end = comment > index ? comment : quotedEnd(sql, index);
    out += end > index ? " " : sql[index];
    index = Math.max(end, index + 1);
  }
  return out;
}

/**
 * Why `migrate` won't take these migrations, if it won't: the first one in which `control` finds a
 * statement that starts or ends a transaction, named by its keywords.
 */
export function ownTransactions(
  migrations: readonly { file: string; sql: string }[],
  control: (sql: string) => string | undefined,
): string | undefined {
  for (const { file, sql } of migrations) {
    const found = control(sql);
    if (found !== undefined) {
      return `${file} has its own ${found}; leave out BEGIN, COMMIT and ROLLBACK, since migrate runs each migration in a transaction of its own`;
    }
  }
  return undefined;
}
