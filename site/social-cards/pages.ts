// Reads what each page's social card says from its frontmatter, for draw.ts and place.ts.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

/** A page's title and description, as its frontmatter has them. */
export interface PageText {
  title: string;
  description: string;
}

/**
 * Each page's text by the name Blume gives its card: `/scopes` is `scopes`, and `/` is `index`. A
 * page with no title or description is left out, since its card would say too little.
 */
export function pageTexts(site: string): Map<string, PageText> {
  const docs = join(site, "docs");
  const files = readdirSync(docs, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.mdx?$/.test(file) && !file.startsWith("_"))
    .map((file) => ({ file, name: cardName(file) }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  const texts = new Map<string, PageText>();
  for (const { file, name } of files) {
    const text = textOf(join(docs, file));
    if (text !== undefined) texts.set(name, text);
  }
  return texts;
}

/** `(basics)/scopes.mdx` is `scopes`, and a folder's own page, `guides/index.md`, is `guides`. */
function cardName(file: string): string {
  return file
    .replace(/^\([^)]+\)\//, "")
    .replace(/\.mdx?$/, "")
    .replace(/\/index$/, "");
}

function textOf(file: string): PageText | undefined {
  const frontmatter = /^---\n([\s\S]*?)\n---$/m.exec(readFileSync(file, "utf8"))?.[1];
  const { title, description } = (parse(frontmatter ?? "") ?? {}) as Partial<PageText>;
  return title && description ? { title, description } : undefined;
}
