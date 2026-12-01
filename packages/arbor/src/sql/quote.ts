// A table's or column's name quoted for SQL, as every database here quotes it: what the writers and the SQL still joined by hand share.

/** Quotes an identifier; embedded double quotes are doubled. */
export function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}
