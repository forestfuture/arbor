// Draws each page's social card in Bogue Light, whose file it's given: vp run docs:cards <bogue-light.ttf>
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { render } from "takumi-js";
import { container, googleFonts, image, text, type Node } from "takumi-js/helpers";
import { pageTexts, type PageText } from "./pages.ts";

const site = join(import.meta.dirname, "..");
const width = 1200;
const height = 630;
const ink = "#0a0a0a";
const gray = "#666666";

/** The home page's card says what Arbor is, in place of the page's long title. */
const tagline: PageText = {
  title: "Active Record ORM for TypeScript",
  description: "Cloudflare D1, Postgres, MySQL, and SQLite",
};

const icon = readFileSync(join(site, "public/icon.svg")).toString("base64");

function heading(value: string, fontSize: number, lineHeight = 1.15): Node {
  return text(value, {
    color: ink,
    fontFamily: "Bogue",
    fontSize,
    fontWeight: 300,
    lineHeight,
    maxWidth: 1056,
  });
}

/** The mark beside the name, as the site's header has them. */
function brand(size: number): Node {
  const name = heading("Arbor", Math.round(size * 1.05), 1);
  return container({
    style: { display: "flex", alignItems: "center", gap: Math.round(size * 0.27) },
    children: [
      image({ src: `data:image/svg+xml;base64,${icon}`, width: size, height: size }),
      container({
        style: { display: "flex", marginTop: Math.round(size * 0.06) },
        children: [name],
      }),
    ],
  });
}

function card(brandSize: number, titleSize: number, { title, description }: PageText): Node {
  const deck = text(description, {
    color: gray,
    fontFamily: "Inter",
    fontSize: 32,
    lineHeight: 1.4,
    marginTop: 22,
    maxWidth: 900,
    textWrap: "balance",
  });
  return container({
    style: {
      backgroundColor: "#ffffff",
      display: "flex",
      flexDirection: "column",
      height,
      justifyContent: "space-between",
      padding: 72,
      width,
    },
    children: [
      brand(brandSize),
      container({
        style: { display: "flex", flexDirection: "column" },
        children: [heading(title, titleSize), deck],
      }),
    ],
  });
}

/** The home page's mark is large, since a link preview can be as small as a thumbnail. */
function cardFor(name: string, page: PageText): Node {
  if (name === "index") return card(128, 62, tagline);
  return card(64, page.title.length > 20 ? 84 : 100, page);
}

async function drawCards(font: string): Promise<void> {
  // The site's own fonts: Bogue for headings, and Blume's default, Inter, for the rest.
  const bogue = { name: "Bogue", data: readFileSync(font), weight: 300, style: "normal" as const };
  const fonts = [bogue, ...(await googleFonts([{ name: "Inter", weight: 400 }]))];
  const pages = pageTexts(site);
  const out = join(import.meta.dirname, "cards");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out);
  for (const [name, page] of pages) {
    const png = await render(cardFor(name, page), { fonts, format: "png", width, height });
    writeFileSync(join(out, `${name}.png`), png);
  }
  const drawn = JSON.stringify(Object.fromEntries(pages), null, 2);
  writeFileSync(join(import.meta.dirname, "cards.json"), `${drawn}\n`);
  console.log(`Drew ${pages.size} cards.`);
}

const [font] = process.argv.slice(2);
if (font === undefined) {
  console.error("Name Bogue Light's desktop file: vp run docs:cards <bogue-light.ttf>");
  process.exitCode = 1;
} else {
  await drawCards(font);
}
