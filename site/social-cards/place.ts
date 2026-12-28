// Puts the drawn social cards in the built site, over the ones Blume generates. Run after blume build.
import { copyFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { pageTexts, type PageText } from "./pages.ts";

/**
 * Copies the drawn cards over Blume's in `dist/og/`, so their URLs and size tags stay as Blume wrote
 * them. A page whose text has changed since its card was drawn, or that has none, keeps Blume's:
 * drawing takes a licensed font, which not everyone who edits a page has. Returns those pages.
 */
export function placeCards(site: string): string[] {
  const generated = join(site, "dist/og");
  const cards = join(site, "social-cards/cards");
  const record = readFileSync(join(site, "social-cards/cards.json"), "utf8");
  const drawn = new Map(Object.entries(JSON.parse(record) as Record<string, PageText>));
  const pages = pageTexts(site);
  const keptFromBlume: string[] = [];
  // Blume's own list of cards says which pages the site has: a draft, for one, has none.
  for (const file of readdirSync(generated, { recursive: true, encoding: "utf8" }).sort()) {
    if (!file.endsWith(".png")) continue;
    const name = file.slice(0, -".png".length);
    const isCurrent = isSameText(drawn.get(name), pages.get(name)) && existsSync(join(cards, file));
    if (isCurrent) copyFileSync(join(cards, file), join(generated, file));
    else keptFromBlume.push(name);
  }
  return keptFromBlume;
}

function isSameText(drawn: PageText | undefined, page: PageText | undefined): boolean {
  if (drawn === undefined || page === undefined) return false;
  return drawn.title === page.title && drawn.description === page.description;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const keptFromBlume = placeCards(join(import.meta.dirname, ".."));
  if (keptFromBlume.length > 0) {
    console.warn(
      `Blume's own social card is kept for ${keptFromBlume.join(", ")}. Once each has a title and a description, draw theirs: vp run docs:cards <bogue-light.ttf>`,
    );
  }
}
