// Postgres links a number key to a number of another type or width at the narrower one's precision (#625), reading a decimal past a double precision's range as linking nothing (#628); and a query of a table that finds no row, from which a link or a bulk row reads a column's type.
import { quoteIdentifier } from "../../query-tables.ts";
import type { StoredColumn } from "../tree.ts";

/**
 * The magnitudes a binary floating-point type's cast accepts, as powers of 2: those that round to
 * one of its values besides zero. They lie past half its least subnormal, `2 ** -lowest`, which
 * rounds to zero, and below the midpoint of its greatest value and the next power of 2,
 * `2 ** highest - 2 ** step`, which rounds to infinity: the cast refuses both (#623).
 */
interface Magnitudes {
  readonly lowest: bigint;
  readonly highest: bigint;
  readonly step: bigint;
}

/** Whether `column` is a number of any stored type: an integer, a real or a decimal. */
const isNumber = ({ storedType }: StoredColumn) =>
  storedType === "integer" || storedType === "real" || storedType === "decimal";

/** A 4-byte `real`'s (`float4`) magnitudes (#623). */
const float4Magnitudes: Magnitudes = { lowest: 150n, highest: 128n, step: 103n };

/** A `double precision`'s (`float8`) magnitudes (#628). */
const float8Magnitudes: Magnitudes = { lowest: 1075n, highest: 1024n, step: 970n };

/**
 * Whether `number`, a `numeric`, is within `magnitudes`, compared exactly. The least bound is
 * compared as its product with `2 ** lowest`, a whole number, since a `numeric` holds a fraction
 * that small only rounded. The product is taken only below the greatest bound, so a `numeric` of
 * any size can't overflow it.
 */
function isWithin(number: string, { lowest, highest, step }: Magnitudes): string {
  const limit = 2n ** highest - 2n ** step;
  return `CASE WHEN ABS(${number}) < ${limit} THEN ABS(${number}) * ${2n ** lowest} > 1 ELSE false END`;
}

/**
 * `selected` from a query of `table`, already quoted, that finds no row: NULL, of the type
 * `selected` has in the table. A query names the table as a table, where a cast to its row type
 * (`NULL::"point"`) would find a type of Postgres's own first, should the table share its name
 * (#623, #626).
 */
export const noRowOf = (table: string, selected: string) =>
  `(SELECT ${selected} FROM ${table} WHERE false)`;

/**
 * Whether a cast of `decimal`, a `numeric`, to a binary floating-point type accepts it: zero,
 * within `magnitudes`, or an infinity or NaN, which a `numeric` orders past every number.
 */
const isCastableDecimal = (decimal: string, magnitudes: Magnitudes) =>
  `${decimal} = 0 OR ${isWithin(decimal, magnitudes)} OR ABS(${decimal}) >= 'Infinity'`;

/** `key` cast to `type` when `isCastable` holds; otherwise NULL, which links nothing. */
const castWhen = (isCastable: string, key: string, type: string) =>
  `CASE WHEN ${isCastable} THEN CAST(${key} AS ${type}) END`;

/**
 * Whether `column` is a 4-byte `real` (`float4`). Its type is read from a query of
 * its table that finds no row, not from the row being linked, so the test is the same for every
 * row and the column's index is still searched.
 */
function isFloat4({ table, column }: StoredColumn): string {
  return `pg_typeof(${noRowOf(quoteIdentifier(table), quoteIdentifier(column))}) = 'real'::regtype`;
}

/**
 * Whether `number`, a `double precision`, is one a cast to a `real` accepts: zero, an infinity,
 * NaN, which Postgres orders past them, or within `magnitudes`. Each bound is an exact power of 2,
 * so it's compared without rounding, and nothing is multiplied, so nothing can overflow.
 */
function isRealDouble(number: string, { lowest, highest, step }: Magnitudes): string {
  const power = (exponent: bigint) => `CAST(2 AS DOUBLE PRECISION) ^ (${exponent})`;
  const magnitude = `ABS(${number})`;
  const within = `${magnitude} > ${power(-lowest)} AND ${magnitude} < ${power(highest)} - ${power(step)}`;
  return `${number} = 0 OR ${magnitude} >= 'Infinity' OR (${within})`;
}

/**
 * A `double precision` or decimal key as a `real`, when a `real` holds it; otherwise NULL, which
 * links nothing. A decimal is compared as a `numeric`, exactly, since it may hold a number past a
 * `double precision`'s range; its infinities and NaN link.
 */
function asReal(key: string, { storedType }: StoredColumn): string {
  const isCastable =
    storedType === "real"
      ? isRealDouble(key, float4Magnitudes)
      : isCastableDecimal(key, float4Magnitudes);
  return castWhen(isCastable, key, "REAL");
}

/**
 * A real key as `type`, read through its text: under Postgres's default `extra_float_digits`,
 * the shortest that reads back as the same value (`0.1`), rather than its exact widening. Its
 * record reads the same text under any setting, so the link compares the value the record holds.
 */
const throughText = (key: string, type: string) => `CAST(CAST(${key} AS TEXT) AS ${type})`;

/**
 * A real or decimal key as a `double precision`. A decimal is cast only when a `double precision`
 * holds it; otherwise it's NULL, which links nothing rather than failing the query (#628). Its
 * infinities and NaN link. It's compared as a `numeric` read through its text, which is exact for
 * a `numeric` column and, for a decimal attribute declared over a `real` column, reads back as the
 * same value, so every value that column holds links: a `numeric` cast would keep 15 digits only.
 */
function asDouble(key: string, { storedType }: StoredColumn): string {
  if (storedType === "real") return `CAST(${key} AS DOUBLE PRECISION)`;
  const isCastable = isCastableDecimal(throughText(key, "NUMERIC"), float8Magnitudes);
  return castWhen(isCastable, key, "DOUBLE PRECISION");
}

/** Whether `column` alone is a `float4`: `other`, when it's a real too, isn't one. */
function isOnlyFloat4(column: StoredColumn, other: StoredColumn): string {
  const otherIsWide = other.storedType === "real" ? ` AND NOT ${isFloat4(other)}` : "";
  return isFloat4(column) + otherIsWide;
}

/**
 * A number key linked to a number of another width or type, compared at a `float4`'s precision
 * when either is a `float4` real rather than by widening the `float4` (#625). A `double
 * precision` or a decimal linked to a `float4` is rounded to a `real`, as a condition bound to
 * it reads its value, and a `float4` linked to a `double precision` is read through its text, as
 * its record holds it. A real of either width linked to a decimal is read through its text as a
 * `numeric`, so the decimal's index is searched and a decimal of any size compares without
 * failing. Every other link compares as a `double precision`, which Postgres widens a `float4`
 * column to exactly, so the CASE's branches agree on one type, and a decimal a `double precision`
 * can't hold links nothing (#628). An integer on either side is left as it is: a `float4` that
 * equals an integer widens to it exactly.
 */
function linkedWidth(key: string, keyColumn: StoredColumn, linked: StoredColumn): string {
  if (keyColumn.storedType === "integer" || linked.storedType === "integer") return key;
  if (linked.storedType === "decimal") {
    return keyColumn.storedType === "real" ? throughText(key, "NUMERIC") : key;
  }
  // The linked column is a real.
  const cases = [`WHEN ${isOnlyFloat4(linked, keyColumn)} THEN ${asReal(key, keyColumn)}`];
  if (keyColumn.storedType === "real") {
    const shortest = throughText(key, "DOUBLE PRECISION");
    cases.push(`WHEN ${isOnlyFloat4(keyColumn, linked)} THEN ${shortest}`);
  }
  return `CASE ${cases.join(" ")} ELSE ${asDouble(key, keyColumn)} END`;
}

/**
 * `key`, of `keyColumn`, as it compares with `linked`'s column: a number key linked to a number
 * of another width or type at the narrower one's precision (#625); any other key, linked to its
 * own kind, as it is.
 */
export function linkedKey(key: string, keyColumn: StoredColumn, linked: StoredColumn): string {
  return isNumber(linked) && isNumber(keyColumn) ? linkedWidth(key, keyColumn, linked) : key;
}
