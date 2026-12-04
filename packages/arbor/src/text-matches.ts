// Text conditions for `where` (#745): `contains`, `startsWith` and `endsWith`, matching their text literally, ignoring case unless asked not to.

/** @internal The library's key for reading a TextMatch's parts. */
export const textMatchParts = Symbol("textMatchParts");

/** Where a pattern condition's text goes in the value: anywhere, first or last. */
export type TextPosition = "contains" | "startsWith" | "endsWith";

/** What a TextMatch matches: its text, at its position, with regard to case or not. */
export interface TextMatchParts {
  readonly position: TextPosition;
  readonly text: string;
  readonly caseSensitive: boolean;
}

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
 * `contains`, `startsWith` and `endsWith`; a class, so it's never mistaken for an attribute's
 * value.
 */
export class TextMatch {
  readonly #parts: TextMatchParts;

  /** @internal Use `contains`, `startsWith` or `endsWith`. */
  constructor(parts: TextMatchParts) {
    this.#parts = parts;
  }

  /** @internal What the compiler needs: the text, where it goes, and whether case counts. */
  get [textMatchParts](): TextMatchParts {
    return this.#parts;
  }
}

/** A pattern condition, its text checked, ignoring case unless `caseSensitive` is `true`. */
function pattern(position: TextPosition, text: string, options: CaseOptions): TextMatch {
  if (typeof text !== "string") {
    throw new TypeError(`${position}() needs text, not ${text === null ? "null" : typeof text}`);
  }
  return new TextMatch({ position, text, caseSensitive: options.caseSensitive === true });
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
