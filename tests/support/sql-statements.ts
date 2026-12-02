// A test's SQL split into its statements, at each `;` outside a quoted name, a string or a comment, as a migration tool splits a file.
const quotes: Record<string, string> = { "'": "'", '"': '"', "`": "`", "[": "]" };

/** Where the comment or quote that starts at `at` ends, or undefined when none starts there. */
function skipped(sql: string, at: number): number | undefined {
  const two = sql.slice(at, at + 2);
  if (two === "--") {
    const end = sql.indexOf("\n", at);
    return end === -1 ? sql.length : end;
  }
  if (two === "/*") {
    const end = sql.indexOf("*/", at + 2);
    return end === -1 ? sql.length : end + 2;
  }
  const close = quotes[sql[at]!];
  if (close === undefined) return undefined;
  const end = sql.indexOf(close, at + 1);
  return end === -1 ? sql.length : end + 1;
}

/** The statements in `sql`, trimmed, the empty ones left out. */
export function statementsOf(sql: string): string[] {
  const statements: string[] = [];
  let start = 0;
  let at = 0;
  while (at < sql.length) {
    const end = skipped(sql, at);
    if (end !== undefined) {
      at = end;
      continue;
    }
    if (sql[at] === ";") {
      statements.push(sql.slice(start, at));
      start = at + 1;
    }
    at++;
  }
  statements.push(sql.slice(start));
  return statements.map((statement) => statement.trim()).filter(Boolean);
}
