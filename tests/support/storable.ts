// Generated values the conformance suite's adapter can store: none holding a NUL on one whose text can't (nul-in-text), no time outside the years one keeps (datetime-range), and no JSON number but a safe integer where its JSON parser rounds one (json-double-parsing).
import type * as fc from "fast-check";
import { isAllowed } from "../conformance/allowed-differences.ts";
import { providedAdapter } from "./harness.ts";

/** Whether `value` holds a NUL anywhere: in a string, or an array's or object's keys or values. */
function hasNul(value: unknown, seen = new Set<unknown>()): boolean {
  if (typeof value === "string") return value.includes("\u0000");
  if (typeof value !== "object" || value === null || seen.has(value)) return false;
  seen.add(value);
  return Reflect.ownKeys(value).some(
    (key) =>
      (typeof key === "string" && key.includes("\u0000")) ||
      hasNul((value as Record<PropertyKey, unknown>)[key], seen),
  );
}

/**
 * Whether `value` is a time, or text that reads as one, outside the years 1000 to 9999, or a list
 * holding one.
 */
function isOutOfRange(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(isOutOfRange);
  const time =
    value instanceof Date ? value.getTime() : typeof value === "string" ? Date.parse(value) : NaN;
  if (Number.isNaN(time)) return false;
  const year = new Date(time).getUTCFullYear();
  return year < 1000 || year > 9999;
}

/**
 * `values`, without those holding a NUL where the adapter refuses one, or a time outside the
 * years it keeps.
 */
export function storable<T>(values: fc.Arbitrary<T>): fc.Arbitrary<T> {
  const adapter = providedAdapter();
  const isNulRefused = isAllowed(adapter, "nul-in-text");
  const isRangeLimited = isAllowed(adapter, "datetime-range");
  if (!isNulRefused && !isRangeLimited) return values;
  return values.filter(
    (value) => !(isNulRefused && hasNul(value)) && !(isRangeLimited && isOutOfRange(value)),
  );
}

/** Whether `value` is a number other than a safe integer, or a list or object holding one. */
function hasDouble(value: unknown): boolean {
  if (typeof value === "number") return !Number.isSafeInteger(value);
  if (typeof value !== "object" || value === null) return false;
  return Object.values(value).some(hasDouble);
}

/**
 * JSON `values` the adapter's JSON column keeps: those `storable` keeps, with no number but a safe
 * integer where the database's JSON parser rounds one.
 */
export function storableJson<T>(values: fc.Arbitrary<T>): fc.Arbitrary<T> {
  const stored = storable(values);
  if (!isAllowed(providedAdapter(), "json-double-parsing")) return stored;
  return stored.filter((value) => !hasDouble(value));
}
