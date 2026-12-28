// Reads what each page's social card says from its frontmatter, for draw.ts and place.ts.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

/** A page's title and description, as its frontmatter has them. */
export interface PageText {
  title: string;
  description: string;
}

/** Each page's text by the name Blume gives its card: `/scopes` is `scopes`, and `/` is `index`. */
export function pageTexts(site: string): Map<string, PageText> {
  const docs = join(site, "docs");
  const files = readdirSync(docs, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.mdx?$/.test(file) && !file.startsWith("_"))
    .map((file) => ({ file, name: file.replace(/^\([^)]+\)\//, "").replace(/\.mdx?$/, "") }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  return new Map(files.map(({ file, name }) => [name, textOf(join(docs, file))]));
}

function textOf(file: string): PageText {
  const frontmatter = /^---\n([\s\S]*?)\n---$/m.exec(readFileSync(file, "utf8"))?.[1];
  const { title, description } = parse(frontmatter ?? "{}") as Partial<PageText>;
  if (!title || !description) throw new Error(`${file} needs a title and a description.`);
  return { title, description };
}
