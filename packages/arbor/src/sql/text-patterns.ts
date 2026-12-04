// A text condition's text as a database's pattern (#745): LIKE's, its wildcards and its escape character escaped, and GLOB's, its wildcards in brackets, so every character matches itself.
import type { TextPattern } from "./tree.ts";

/** The character a LIKE pattern escapes its wildcards with: one no database's strings escape. */
export const likeEscape = "!";

/** `text` between the wildcards its position needs: `any` before it, after it, or both. */
function placed(text: string, { position }: TextPattern, any: string): string {
  if (position === "startsWith") return `${text}${any}`;
  if (position === "endsWith") return `${any}${text}`;
  return `${any}${text}${any}`;
}

/** The pattern's text as a GLOB pattern, its `*`, `?` and `[` each in brackets, which match it alone. */
export function globPattern(pattern: TextPattern): string {
  const escaped = pattern.text.replace(/[*?[]/g, (character) => `[${character}]`);
  return placed(escaped, pattern, "*");
}

/** The pattern's text as a LIKE pattern, its `%`, `_` and `!` escaped with `!`. */
export function likePattern(pattern: TextPattern): string {
  const escaped = pattern.text.replace(/[!%_]/g, (character) => `${likeEscape}${character}`);
  return placed(escaped, pattern, "%");
}
