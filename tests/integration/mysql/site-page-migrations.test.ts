// The standalone guide pages' MySQL migrations (site/snippets/pages/<page>/mysql/): each applies on MySQL and on MariaDB, so the tables a page shows for MySQL are ones the server creates.
import { describe, test } from "vite-plus/test";
import { openMysqlDatabase } from "../../support/mysql.ts";
import { pageMigrations, standalonePages } from "../../support/page-projects.ts";

describe("the standalone pages' MySQL migrations", () => {
  test.each(standalonePages)("%s's apply", async (page) => {
    const database = await openMysqlDatabase(pageMigrations(page, "mysql"));
    await database.dispose();
  });
});
