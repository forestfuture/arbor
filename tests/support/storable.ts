// Generated values the conformance suite's adapter can store: none holding a NUL on one whose text can't (nul-in-text), and no time outside the years one keeps (datetime-range).
import type fc from "fast-check";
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
