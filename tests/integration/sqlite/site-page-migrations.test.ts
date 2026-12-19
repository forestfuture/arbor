// The standalone guide pages' migrations (site/snippets/pages/<page>/migrations/), which a page shows for D1 and for SQLite: each applies on a SQLite file too.
import { readFileSync } from "node:fs";
import { describe, test } from "vite-plus/test";
import { pageMigrations, standalonePages } from "../../support/page-projects.ts";
import { openSqliteFile } from "../../support/sqlite.ts";

describe("the standalone pages' migrations, on SQLite", () => {
  test.each(standalonePages)("%s's apply", (page) => {
    const sql = pageMigrations(page, "migrations").map((file) => readFileSync(file, "utf8"));
    openSqliteFile(sql.join("\n")).dispose();
  });
});
