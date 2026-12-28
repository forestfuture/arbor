// Puts the drawn social cards in the built site, over the ones Blume generates. Run after blume build.
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { pageTexts, type PageText } from "./pages.ts";

/**
 * Copies each page's card over Blume's in `dist/og/`, so its URL and size tags stay as Blume wrote
 * them. A page whose text has changed since its card was drawn, or that has none, keeps Blume's:
 * drawing takes a licensed font, which not everyone who edits a page has. Returns those pages.
 */
export function placeCards(site: string): string[] {
  const cards = join(site, "social-cards");
  const drawn = JSON.parse(readFileSync(join(cards, "cards.json"), "utf8")) as Record<
    string,
    PageText
  >;
  const left: string[] = [];
  for (const [name, text] of pageTexts(site)) {
    const generated = join(site, "dist/og", `${name}.png`);
    if (!existsSync(generated)) throw new Error(`Blume generated no dist/og/${name}.png.`);
    if (isSameText(drawn[name], text)) copyFileSync(join(cards, "cards", `${name}.png`), generated);
    else left.push(name);
  }
  return left;
}

function isSameText(drawn: PageText | undefined, page: PageText): boolean {
  return drawn?.title === page.title && drawn.description === page.description;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const left = placeCards(join(import.meta.dirname, ".."));
  if (left.length > 0) {
    console.warn(
      `Blume's own social card is kept for ${left.join(", ")}: draw theirs with \`vp run docs:cards <bogue-light.ttf>\`.`,
    );
  }
}
