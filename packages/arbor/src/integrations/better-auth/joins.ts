// Better Auth's one-to-one joins (#750): after the base rows load, one query per joined table for the rows their keys name, each attached to its base row, or `null`; a one-to-many join left out, so Better Auth's factory runs its own queries.
import type { JoinConfig } from "better-auth/adapters";

/** A row, keyed by the names Better Auth reads its values by. */
export type Row = Record<string, unknown>;

/** The rows of a joined table whose `field` holds one of `values`, through its Model's default scope. */
export type JoinedRows = (
  target: { model: string; modelKey?: string | undefined },
  field: string,
  values: readonly unknown[],
) => Promise<Row[]>;

/** A value a join matches on: a key, or a field that references one. */
type Key = string | number | bigint;

/** Whether a row's value can be matched on: a key's, not null or undefined. */
function isKey(value: unknown): value is Key {
  const kind = typeof value;
  return kind === "string" || kind === "number" || kind === "bigint";
}

/** The keys a list of rows holds in `field`, once each, leaving out null and undefined. */
function keysOf(rows: readonly Row[], field: string): Key[] {
  const keys = new Map<string, Key>();
  for (const row of rows) {
    const value = row[field];
    if (isKey(value)) keys.set(String(value), value);
  }
  return [...keys.values()];
}

/** The text a key is matched by, so `1` and `1n` match. */
function matchedBy(value: unknown): string | undefined {
  return isKey(value) ? String(value) : undefined;
}

/** Attaches to each row, as `name`, the joined row its `on.from` value names, or `null`. */
async function attach(
  rows: readonly Row[],
  name: string,
  { modelKey, on }: JoinConfig[string],
  joinedRows: JoinedRows,
): Promise<void> {
  const keys = keysOf(rows, on.from);
  const found = keys.length === 0 ? [] : await joinedRows({ model: name, modelKey }, on.to, keys);
  const byKey = new Map(found.map((joined) => [matchedBy(joined[on.to]), joined]));
  for (const row of rows) {
    const key = matchedBy(row[on.from]);
    row[name] = (key !== undefined && byKey.get(key)) || null;
  }
}

/**
 * Serves `join`'s one-to-one joins on `rows`, attaching each joined row to its base row in place,
 * with one query per joined table, whatever the number of rows. A one-to-many join isn't served:
 * Better Auth's factory sees its key missing and queries the joined table for each row itself, as
 * a per-row `limit` would need.
 */
export async function attachJoins(
  rows: readonly Row[],
  join: JoinConfig | undefined,
  joinedRows: JoinedRows,
): Promise<void> {
  for (const [name, config] of Object.entries(join ?? {})) {
    if (config.relation === "one-to-one") await attach(rows, name, config, joinedRows);
  }
}
