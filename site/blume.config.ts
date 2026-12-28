import { defineConfig } from "blume";
import { script } from "blume/analytics";
import { feedbackScript } from "./feedback-script.ts";

export default defineConfig({
  // The site's name, which also names Blume's generated skill: "Arbor" makes it `arbor`, so the
  // package's own skill (agents.skills) replaces it, at /skill.md too.
  title: "Arbor",
  description:
    "Arbor: an Active Record ORM for TypeScript on Cloudflare D1, PostgreSQL, MySQL, and SQLite, for Cloudflare Workers, Node.js, and Bun.",
  github: { owner: "forestfuture", repo: "arbor", dir: "site" },
  lastModified: "git",
  // The mark for each color mode, also the favicons (Blume finds icon.svg and its -dark sibling by
  // name). Blume's own header shows it on the 404 page; components/HeaderLogo.astro and
  // HomeHeader.astro show the same files everywhere else.
  logo: { image: { light: "/icon.svg", dark: "/icon-dark.svg" } },
  // Cloudflare Web Analytics counts page views, turned on for the zone in the dashboard. Adding
  // Blume's cloudflare() adapter as well would count each view twice, and it has no event API. So
  // each page's rating and comment go to the guide's own Worker instead, which keeps them in the
  // arbor-docs-feedback D1 database (worker/, #245). Neither sets a cookie.
  analytics: [script({ content: feedbackScript })],
  feedback: { comments: true },
  theme: {
    accent: { light: "#9651e0", dark: "#ad7de3" },
    // No `fonts`: the headings' font, Bogue Light, is licensed for the web but can't be committed,
    // so theme.css loads it from fonts.forestfuture.dev instead of Blume self-hosting it.
  },
  // The guide draws its own social cards, in Bogue, and the build puts them over Blume's
  // (social-cards/). A page whose card isn't drawn yet keeps Blume's, with the mark on it.
  seo: { og: { logo: "/icon.svg" } },
  footer: {
    copyright: "Arbor ORM is a ForestFuture project",
    links: [{ label: "ForestFuture", href: "https://forestfuture.dev" }],
  },
  agents: {
    llmsTxt: {
      details:
        "Arbor ORM is `@forestfuture/arbor` on npm, an Active Record ORM for TypeScript on Cloudflare D1, PostgreSQL, MySQL, and SQLite, for Cloudflare Workers, Node.js, and Bun, with an adapter for each database inside it: `@forestfuture/arbor/d1` for D1, `@forestfuture/arbor/postgresql` for Postgres, `@forestfuture/arbor/mysql` for MySQL and MariaDB, and `@forestfuture/arbor/sqlite` for a SQLite file on Node.js or Bun. Install its agent skill, with the rules for writing Arbor code, using `npx skills add forestfuture/arbor`. Every behavior the tests prove is in the [behavior contract](https://github.com/forestfuture/arbor/blob/main/docs/contract.md). The installed package ships this guide for its own version at `node_modules/@forestfuture/arbor/llms-full.txt`.",
    },
    // Published at /.well-known/agent-skills/arbor/SKILL.md, in place of Blume's generated skill.
    skills: "../packages/arbor/skills",
    contentSignals: { aiTrain: false },
  },
  deployment: { site: "https://arbor.forestfuture.dev" },
});
