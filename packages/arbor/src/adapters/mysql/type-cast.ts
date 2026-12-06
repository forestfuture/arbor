// How MySQL's and MariaDB's values read as the core keeps them (#697): dates, times and decimals as their text, JSON as its text, integers as numbers while they're safe, and doubles and floats as the number their text says (#784).
import type { TypeCast } from "./mysql2.ts";

/** Types read as their own text: the core reads a zoneless datetime as UTC, and a decimal exactly. */
const asText = new Set(["DATETIME", "TIMESTAMP", "DATE", "TIME", "NEWDECIMAL", "DECIMAL"]);

/**
 * A `BIGINT`'s number, or the value as a JavaScript `bigint` past a safe integer, which the core
 * refuses to read, naming its attribute, so a key is never silently wrong.
 */
function integer(text: string | null): number | bigint | null {
  if (text === null) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : BigInt(text);
}

/** Types read as the number their text says: mysql2's own parser before 3.25.0 reads some numbers a digit off (#784). */
const asNumber = new Set(["DOUBLE", "FLOAT"]);

/** A double's or a float's number, from the text MySQL sends, which has every digit. */
function double(text: string | null): number | null {
  return text === null ? null : Number(text);
}

/**
 * What each query reads its columns with: given per query, so the app's own mysql2 (and its Pool's
 * other queries) keep mysql2's defaults. A `TINYINT(1)` reads as 1 or 0 already.
 */
export const typeCast: TypeCast = (field, next) => {
  if (asText.has(field.type)) return field.string();
  // MariaDB's JSON is LONGTEXT, which mysql2 would parse by its extended format (#698).
  if (field.type === "JSON" || field.extendedFormat === "json") return field.string("utf8");
  if (field.type === "LONGLONG") return integer(field.string());
  if (asNumber.has(field.type)) return double(field.string());
  return next();
};
