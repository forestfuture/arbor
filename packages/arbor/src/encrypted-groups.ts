// Groups of an attribute encrypted under more than one key (#651): while a key is rotated, one value has a ciphertext, so a group, for each key, and a Map would keep only the last.
import { type Attribute, attributeFor } from "./attribute.ts";
import type { GroupedCalculation, Grouping } from "./compiler.ts";
import { keyAlias } from "./compiler.ts";
import { IncompatibleRelation } from "./errors.ts";
import type { QueryDescription } from "./query.ts";
import { SafeSql } from "./sql.ts";

/** A group as the database returned it, its key and its result read. */
interface Group {
  readonly row: Record<string, unknown>;
  readonly key: unknown;
  readonly result: unknown;
}

/**
 * Each group's result by its key, with the groups of one value under different keys counted
 * together. Any other calculation of them throws: an average, an extreme's tie or a count of
 * distinct values can't be made from the parts.
 */
export function groupResults(
  query: QueryDescription,
  { terms }: Grouping,
  calculation: GroupedCalculation,
  groups: readonly Group[],
): Map<unknown, unknown> {
  const encrypted = terms.find(
    (term): term is string =>
      typeof term === "string" && attributeFor(query.model, term).encryptionMode !== undefined,
  );
  if (encrypted === undefined) return new Map(groups.map(({ key, result }) => [key, result]));
  const joined = new Map<string, { key: unknown; result: unknown }>();
  const identityOf = identityReader(query, terms);
  for (const { row, key, result } of groups) {
    const identity = identityOf(row);
    const same = joined.get(identity);
    if (same === undefined) joined.set(identity, { key, result });
    else same.result = addedCount(query, calculation, encrypted, [same.result, result]);
  }
  return new Map([...joined.values()].map(({ key, result }) => [key, result]));
}

/** Two groups' counts, added, or `IncompatibleRelation` for a calculation that isn't a plain count. */
function addedCount(
  { distinct }: QueryDescription,
  { operation, operand }: GroupedCalculation,
  encrypted: string,
  counts: readonly [unknown, unknown],
): number {
  const isPlainCount = operation === "count" && (distinct !== true || operand === undefined);
  if (isPlainCount) return Number(counts[0]) + Number(counts[1]);
  throw new IncompatibleRelation(
    `${operation}() can't join the groups of "${encrypted}" that are encrypted under different keys; encrypt the records again under the newest key first`,
  );
}

/** Reads what makes a group the same as another: each term's cell, an encrypted one's decrypted. */
function identityReader(
  { model }: QueryDescription,
  terms: Grouping["terms"],
): (row: Record<string, unknown>) => string {
  const readers = terms.map((term, index) => {
    const alias = keyAlias(model, index);
    const attribute = term instanceof SafeSql ? undefined : attributeFor(model, term);
    return (row: Record<string, unknown>) => comparable(attribute, row[alias]);
  });
  return (row) => JSON.stringify(readers.map((read) => read(row)));
}

/** A key's cell as JSON tells it from any other: NaN, the infinities and a bigint as text. */
function comparable(attribute: Attribute | undefined, cell: unknown): unknown {
  if (attribute?.encryptionMode !== undefined) return attribute.decrypted(cell);
  const isNumeric = typeof cell === "number" || typeof cell === "bigint";
  return isNumeric ? { number: String(cell) } : cell;
}
