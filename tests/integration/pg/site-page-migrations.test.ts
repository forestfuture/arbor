// The standalone guide pages' Postgres migrations (site/snippets/pages/<page>/postgres/): each applies on Postgres, so the tables a page shows for Postgres are ones Postgres creates.
import { describe, test } from "vite-plus/test";
import { pageMigrations, standalonePages } from "../../support/page-projects.ts";
import { openPgSchema } from "../../support/pg.ts";

describe("the standalone pages' Postgres migrations", () => {
  test.each(standalonePages)("%s's apply", async (page) => {
    const schema = await openPgSchema(pageMigrations(page, "postgres"));
    await schema.dispose();
  });
});
