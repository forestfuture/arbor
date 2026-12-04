// Text conditions for `where` (#745): `contains`, `startsWith` and `endsWith`, matching their text literally, ignoring case unless asked not to; and `eq`, ignoring case when asked to.

/** @internal The library's key for reading a TextMatch's parts. */
export const textMatchParts = Symbol("textMatchParts");

/** Where a pattern condition's text goes in the value: anywhere, first or last. */
export type TextPosition = "contains" | "startsWith" | "endsWith";

/** What a TextMatch matches: a pattern's text, at its position, with regard to case or not. */
export interface PatternParts {
  readonly kind: "pattern";
  readonly position: TextPosition;
  readonly text: string;
  readonly caseSensitive: boolean;
}

/** What a TextMatch matches: a pattern, or `eq`'s value or list, its case ignored. */
export type TextMatchParts = PatternParts | { readonly kind: "equality"; readonly value: unknown };

/** What `eq` can compare ignoring case: text, NULL, or a list of them. */
export type TextValue = string | null | readonly (string | null)[];

/** Whether a text condition ignores case. */
export interface CaseOptions {
  /**
   * `true` matches as `=` does on the database: exactly on SQLite, D1 and Postgres, and by the
   * column's collation on MySQL and MariaDB. `false` lowercases both sides with the database's
   * `lower()`.
   */
  caseSensitive?: boolean;
}

/**
 * A condition on an attribute stored as text: `where({ name: contains("an") })`. Made by
 * `contains`, `startsWith`, `endsWith`, and `eq` with `caseSensitive: false`; a class, so it's
 * never mistaken for an attribute's value.
 */
export class TextMatch {
  readonly #parts: TextMatchParts;

  /** @internal Use `contains`, `startsWith`, `endsWith` or `eq`. */
  constructor(parts: TextMatchParts) {
    this.#parts = parts;
  }

  /** @internal What the compiler needs: a pattern's parts, or the value compared ignoring case. */
  get [textMatchParts](): TextMatchParts {
    return this.#parts;
  }
}

/** A pattern condition, its text checked, ignoring case unless `caseSensitive` is `true`. */
function pattern(position: TextPosition, text: string, options: CaseOptions): TextMatch {
  if (typeof text !== "string") {
    throw new TypeError(`${position}() needs text, not ${text === null ? "null" : typeof text}`);
  }
  const caseSensitive = options.caseSensitive === true;
  return new TextMatch({ kind: "pattern", position, text, caseSensitive });
}

/**
 * The attribute holds `text` anywhere: `%`, `_` and every other character match themselves.
 * Case is ignored unless `caseSensitive` is `true`. `contains("")` matches every value but NULL.
 */
export function contains(text: string, options: CaseOptions = {}): TextMatch {
  return pattern("contains", text, options);
}

/** The attribute begins with `text`, matched literally, ignoring case unless `caseSensitive` is `true`. */
export function startsWith(text: string, options: CaseOptions = {}): TextMatch {
  return pattern("startsWith", text, options);
}

/** The attribute ends with `text`, matched literally, ignoring case unless `caseSensitive` is `true`. */
export function endsWith(text: string, options: CaseOptions = {}): TextMatch {
  return pattern("endsWith", text, options);
}

/**
 * Equality, as a plain value in `where` is: `where({ email: eq(email) })` is
 * `where({ email })`, and `eq` gives back its value. With `caseSensitive: false`, the attribute,
 * stored as text, matches the value or any value of a list whatever its case: both sides are
 * lowercased with the database's `lower()`, and a list is bound as one value. On an enum
 * attribute, a value finds the enum's value whose name, or stored text, it equals ignoring case:
 * `eq("LIVE", { caseSensitive: false })` finds `live`.
 */
export function eq<T>(value: T, options?: { caseSensitive?: true }): T;
export function eq(value: TextValue, options: { caseSensitive: false }): TextMatch;
export function eq<T extends TextValue>(value: T, options: CaseOptions): T | TextMatch;
export function eq(value: unknown, options: CaseOptions = {}): unknown {
  if (value === undefined) {
    throw new TypeError("eq() needs a value, not undefined; use eq(null) to match NULL");
  }
  return options.caseSensitive === false ? new TextMatch({ kind: "equality", value }) : value;
}
