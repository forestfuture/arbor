import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { mysql2Driver } from "../../../packages/arbor/cli/adapters/mysql/drivers.ts";
import { chosenDatabase, loadDatabases } from "../../../packages/arbor/cli/project/databases.ts";
import { scratchDirs } from "../../support/scratch.ts";
import { writeMysqlProject, type MysqlDatabases } from "../../support/mysql-project.ts";

const scratch = scratchDirs();

/** The database the command chooses in a project with these entries, and its plugin; or why not. */
async function chosen(databases: MysqlDatabases) {
  const cwd = writeMysqlProject(scratch("mysql-config-", true), databases);
  const loaded = await loadDatabases(cwd);
  return typeof loaded === "string" ? loaded : chosenDatabase(loaded, {});
}

afterEach(() => {
  vi.unstubAllEnvs();
});

// A /mysql entry names its databases as a Postgres one does: `url`, `remoteUrl` and `migrationsDir` (#700).
describe("a /mysql entry", () => {
  test("is read with its migrations folder, migrations by default", async () => {
    const found = await chosen({ DATABASE_URL: { url: "mysql://root@localhost:3306/shop" } });

    expect(typeof found === "string" ? found : [found.adapter.name, found.chosen.binding]).toEqual([
      "mysql",
      "DATABASE_URL",
    ]);
    expect(typeof found !== "string" && found.chosen.migrationsDir).toMatch(/\/migrations$/);
  });

  test.each([
    [{ url: 3 }, "databases.DATABASE_URL.url isn't a string"],
    [{ remoteUrl: false }, "databases.DATABASE_URL.remoteUrl isn't a string"],
    [{ migrationsDir: [] }, "databases.DATABASE_URL.migrationsDir isn't a string"],
  ])("with %o is refused", async (entry, error) => {
    expect(await chosen({ DATABASE_URL: entry })).toBe(`arbor.jsonc: ${error}`);
  });

  test("names its remote database by remoteUrl, with ${NAME} read from the environment, never its password", async () => {
    vi.stubEnv("PRODUCTION_DATABASE_URL", "mysql://app:secret@db.example.com:3306/shop");
    const found = await chosen({ DB: { remoteUrl: "${PRODUCTION_DATABASE_URL}" } });
    if (typeof found === "string") throw new Error(found);

    expect(found.adapter.remote(found.chosen, "migrate")).toEqual({
      name: "shop",
      description: "Remote database DB (shop on db.example.com)",
    });
  });

  test("says which variable a remoteUrl names that isn't set, or that it has none", async () => {
    const unset = await chosen({ DB: { remoteUrl: "${NOT_SET_HERE}" } });
    const none = await chosen({ DB: { url: "mysql://root@localhost/shop" } });
    if (typeof unset === "string" || typeof none === "string") throw new Error("not chosen");

    expect(unset.adapter.remote(unset.chosen, "open")).toBe(
      "The database's remoteUrl names ${NOT_SET_HERE}, which isn't set",
    );
    expect(none.adapter.remote(none.chosen, "open")).toBe(
      "DB has no remoteUrl in arbor.jsonc, which --remote needs",
    );
  });

  test("a remoteUrl that names no database is refused, since there's nothing to migrate", async () => {
    const found = await chosen({ DB: { remoteUrl: "mysql://app@db.example.com:3306" } });
    if (typeof found === "string") throw new Error(found);

    expect(found.adapter.remote(found.chosen, "open")).toBe(
      "DB's remoteUrl names no database: add its name after the host (mysql://…/shop)",
    );
  });
});

// The command loads mysql2, the app's own, only once it reaches a server (#700).
describe("mysql2, for the command", () => {
  test("says to install it when it's missing", () => {
    const missing = () => {
      throw Object.assign(new Error("Cannot find module 'mysql2/promise'"), {
        code: "MODULE_NOT_FOUND",
      });
    };

    expect(mysql2Driver(missing)).toBe(
      "The MySQL adapter needs mysql2, which isn't installed here: run `npm install mysql2`",
    );
  });

  test("throws any other failure to load it", () => {
    const broken = () => {
      throw new Error("mysql2 is broken");
    };

    expect(() => mysql2Driver(broken)).toThrow("mysql2 is broken");
  });
});
