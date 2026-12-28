import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { placeCards } from "../../site/social-cards/place.ts";

const scopes = { title: "Scopes", description: "Name a reusable part of a query." };

/** A built site: one page, Blume's card for it, and any other files given. */
function builtSite(files: Record<string, string>): string {
  const site = mkdtempSync(join(tmpdir(), "site-social-cards-"));
  const page = `---\ntitle: ${scopes.title}\ndescription: ${scopes.description}\n---\n`;
  const all = { "docs/(basics)/scopes.mdx": page, "dist/og/scopes.png": "Blume's card", ...files };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(site, path)), { recursive: true });
    writeFileSync(join(site, path), text);
  }
  return site;
}

const cardOf = (site: string) => readFileSync(join(site, "dist/og/scopes.png"), "utf8");

// The site's build runs this after Blume has written dist/.
describe("the social cards the site's build places", () => {
  test("replace the card Blume generated for the page", () => {
    const site = builtSite({
      "social-cards/cards/scopes.png": "our card",
      "social-cards/cards.json": JSON.stringify({ scopes }),
    });
    expect(placeCards(site)).toEqual([]);
    expect(cardOf(site)).toBe("our card");
  });

  test.each([
    ["title", { ...scopes, title: "Named scopes" }],
    ["description", { ...scopes, description: "Name a query." }],
  ])("leave Blume's, and name the page, once its %s has changed", (_, drawn) => {
    const site = builtSite({
      "social-cards/cards/scopes.png": "our card",
      "social-cards/cards.json": JSON.stringify({ scopes: drawn }),
    });
    expect(placeCards(site)).toEqual(["scopes"]);
    expect(cardOf(site)).toBe("Blume's card");
  });

  test("leave Blume's, and name the page, when none was drawn for it", () => {
    const site = builtSite({ "social-cards/cards.json": "{}" });
    expect(placeCards(site)).toEqual(["scopes"]);
    expect(cardOf(site)).toBe("Blume's card");
  });

  test("fail when Blume generated no card where one belongs", () => {
    const site = builtSite({
      "docs/moved.md": "---\ntitle: Moved\ndescription: A page.\n---\n",
      "social-cards/cards.json": "{}",
    });
    expect(() => placeCards(site)).toThrow("dist/og/moved.png");
  });
});
