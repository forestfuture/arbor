import { describe, expect, test } from "vite-plus/test";
import { cli as mysql } from "../../packages/arbor/cli/adapters/mysql/plugin.ts";
import { cli as postgresql } from "../../packages/arbor/cli/adapters/postgresql/plugin.ts";
import { main } from "../../packages/arbor/cli/main.ts";

/** A database a test names, on a server nothing connects to. */
const chosen = (url: string) => ({
  binding: "DB",
  entry: { url },
  configFile: "/project/arbor.jsonc",
  migrationsDir: "/project/migrations",
  migrationsTable: "schema_migrations",
});

// `arbor console --sandbox` (#107): a discardable copy of the database, where an adapter can make one.
describe("arbor console --sandbox", () => {
  test("is in the help", async () => {
    const lines: string[] = [];

    await main(["console", "--help"], (line) => lines.push(line));

    expect(lines[0]).toMatch(/--sandbox +Open a copy of your database/);
  });

  test("isn't available on PostgreSQL yet", async () => {
    const opened = await postgresql.open("/project", chosen("postgres://localhost:1/shop"), {
      remote: false,
      sandbox: true,
    });

    expect(opened).toBe("--sandbox isn't available on PostgreSQL yet (#833)");
  });

  test("isn't available on MySQL yet", async () => {
    const opened = await mysql.open("/project", chosen("mysql://localhost:1/shop"), {
      remote: false,
      sandbox: true,
    });

    expect(opened).toBe("--sandbox isn't available on MySQL yet (#833)");
  });
});
