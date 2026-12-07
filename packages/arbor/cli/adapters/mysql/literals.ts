// MySQL's string literals as it writes them back in its catalog (`'it''s'`, `'it\'s'`), read as their text; and a string default written as an expression, as a LONGTEXT column's is.

/** What a backslash escape in a MySQL string stands for; any other escaped character is itself. */
const escapes: Readonly<Record<string, string>> = {
  "0": "\0",
  b: "\b",
  n: "\n",
  r: "\r",
  t: "\t",
  Z: "\x1a",
  // These two keep their backslash, as MySQL reads them outside a LIKE pattern.
  "%": "\\%",
  _: "\\_",
};

/** A string literal, with its quotes: `'…'`, in which `''` and `\'` are a quote. */
export const stringLiteral = String.raw`'(?:[^'\\]|\\.|'')*'`;

/** A string literal's text: `'it''s'` and `'it\'s'` → `it's`. */
export function literalText(literal: string): string {
  return literal
    .slice(1, -1)
    .replace(/''|\\(.)/gs, (match, escaped: string | undefined) =>
      escaped === undefined ? "'" : (escapes[escaped] ?? escaped),
    );
}

/** The texts of a list of string literals, each once: `'a','it''s','a'` → `["a", "it's"]`. */
export function literalTexts(list: string): string[] {
  const texts = [...list.matchAll(new RegExp(stringLiteral, "g"))].map(([literal]) =>
    literalText(literal),
  );
  return [...new Set(texts)];
}

/**
 * The text of a string default MySQL keeps as an expression, as a LONGTEXT column's `DEFAULT ('none')`
 * is (#679): its catalog writes it escaped once more, `_utf8mb4\'it\\\'s\'`. Undefined for any
 * other expression, and for text past ASCII, which the catalog garbles (`é` as `Ã©`), so the
 * server keeps that default.
 */
export function expressionText(expression: string): string | undefined {
  const unescaped = expression.replace(/\\(.)/gs, "$1");
  const literal = new RegExp(`^_\\w+(${stringLiteral})$`).exec(unescaped)?.[1];
  if (literal === undefined) return undefined;
  const text = literalText(literal);
  return [...text].every((character) => character.charCodeAt(0) < 128) ? text : undefined;
}
