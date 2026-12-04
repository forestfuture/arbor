// Text conditions for `where` (#745): `contains`, `startsWith` and `endsWith`, matching their text literally.

/** @internal The library's key for reading a TextMatch's parts. */
export const textMatchParts = Symbol("textMatchParts");

/** Where a pattern condition's text goes in the value: anywhere, first or last. */
export type TextPosition = "contains" | "startsWith" | "endsWith";

/** What a TextMatch matches: its text, at its position. */
export interface TextMatchParts {
  readonly position: TextPosition;
  readonly text: string;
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

  /** @internal What the compiler needs: the text, and where it goes. */
  get [textMatchParts](): TextMatchParts {
    return this.#parts;
  }
}

/** A pattern condition, its text checked. */
function pattern(position: TextPosition, text: string): TextMatch {
  if (typeof text !== "string") {
    throw new TypeError(`${position}() needs text, not ${text === null ? "null" : typeof text}`);
  }
  return new TextMatch({ position, text });
}

/**
 * The attribute holds `text` anywhere: `%`, `_` and every other character match themselves.
 * `contains("")` matches every value but NULL.
 */
export function contains(text: string): TextMatch {
  return pattern("contains", text);
}

/** The attribute begins with `text`, matched literally. */
export function startsWith(text: string): TextMatch {
  return pattern("startsWith", text);
}

/** The attribute ends with `text`, matched literally. */
export function endsWith(text: string): TextMatch {
  return pattern("endsWith", text);
}
