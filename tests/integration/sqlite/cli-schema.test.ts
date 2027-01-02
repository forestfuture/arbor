import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { cli } from "../../../packages/arbor/cli/adapters/sqlite/plugin.ts";
import { runSchema } from "../../../packages/arbor/cli/schema/command.ts";
import { scratchDirs } from "../../support/scratch.ts";
import { writeSqliteProject, type SqliteDatabases } from "../../support/sqlite-project.ts";
import { withProcessVersions } from "../../support/sqlite.ts";

const scratch = scratchDirs();

/** Runs `arbor schema` in the project, collecting what it prints. */
async function run(cwd: string, options: Parameters<typeof runSchema>[0] = {}) {
  const output: string[] = [];
  const code = await runSchema({ cwd, ...options }, (line) => output.push(line));
  return { code, output: output.join("\n") };
}

/**
 * A SQLite file at `path` in the project, made as a migrated one is: these tables, and each
 * version in schema_migrations.
 */
function migratedFile(cwd: string, path: string, sql: string, versions: readonly string[]) {
  mkdirSync(join(cwd, path, ".."), { recursive: true });
  const database = new DatabaseSync(join(cwd, path));
  database.exec(sql);
  database.exec("CREATE TABLE schema_migrations (version TEXT PRIMARY KEY)");
  for (const version of versions) {
    database.prepare("INSERT INTO schema_migrations (version) VALUES (?)").run(version);
  }
  database.close();
}

const createUsers = "CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL);";

/** A project on one database with these settings, whose one migration makes users. */
const project = (databases?: SqliteDatabases) =>
  writeSqliteProject(scratch("sqlite-schema-", true), databases, {
    "migrations/20261108090503_create_users.sql": createUsers,
  });

const schemaOf = (cwd: string) => readFileSync(join(cwd, "src/db/schema.ts"), "utf8");

afterEach(() => {
  vi.unstubAllEnvs();
});

// `arbor schema` on a /sqlite project reads the file its entry's `path` names (#694).
describe("arbor schema, on /sqlite", () => {
  test("reads storage/development.sqlite3 by default, naming the sqlite adapter and the binding", async () => {
    const cwd = project();
    migratedFile(cwd, "storage/development.sqlite3", createUsers, ["20261108090503"]);

    const { code, output } = await run(cwd);

    expect([code, output]).toEqual([
      0,
      [
        "Wrote src/db/schema.ts (1 table) from migrations/",
        "Wrote src/models/application-record.ts",
      ].join("\n"),
    ]);
    const schema = schemaOf(cwd);
    expect(schema).toContain('import { sqlite } from "@forestfuture/arbor/sqlite";');
    expect(schema).toContain('adapter: sqlite({ binding: "DATABASE_URL" }),');
    expect(schema).toContain("// Latest migration: 20261108090503_create_users.sql\n");
    expect(schema).toContain('email: { type: "string", null: false },');
    expect(schema).not.toContain("schema_migrations");
  });

  test("reads the path relative to the config file's folder, wherever the command runs", async () => {
    const cwd = scratch("sqlite-schema-", true);
    writeSqliteProject(
      join(cwd, "app"),
      { DATABASE_URL: { path: "db/shop.sqlite3" } },
      {
        "migrations/20261108090503_create_users.sql": createUsers,
      },
    );
    migratedFile(cwd, "app/db/shop.sqlite3", createUsers, ["20261108090503"]);

    const { code, output } = await run(cwd, { config: "app/arbor.jsonc" });

    expect([code, output.split("\n")[0]]).toEqual([
      0,
      "Wrote src/db/schema.ts (1 table) from app/migrations/",
    ]);
  });

  test("reads the file without changing it, leaving its journal mode as it is", async () => {
    const cwd = project();
    migratedFile(cwd, "storage/development.sqlite3", createUsers, ["20261108090503"]);

    const { code } = await run(cwd);

    const database = new DatabaseSync(join(cwd, "storage/development.sqlite3"));
    const mode = database.prepare("PRAGMA journal_mode").get();
    database.close();
    expect([code, mode]).toEqual([0, { journal_mode: "delete" }]);
  });

  test("reads the path relative to arbor.jsonc's folder, with ${NAME} read from the environment", async () => {
    const cwd = project({ DATABASE_URL: { path: "${SHOP_FILE}" } });
    migratedFile(cwd, "db/shop.sqlite3", createUsers, ["20261108090503"]);
    vi.stubEnv("SHOP_FILE", "db/shop.sqlite3");

    const { code } = await run(cwd);

    expect(code).toBe(0);
    expect(schemaOf(cwd)).toContain("export const users = {");
  });

  test("refuses a path naming a variable that isn't set", async () => {
    const cwd = project({ DATABASE_URL: { path: "${SHOP_FILE_UNSET}" } });

    const { code, output } = await run(cwd);

    expect([code, output]).toEqual([
      1,
      "DATABASE_URL's path names ${SHOP_FILE_UNSET}, which isn't set\nWrote nothing to src/db/schema.ts",
    ]);
  });

  test("refuses a missing file, saying to migrate, and creates nothing", async () => {
    const cwd = project();

    const { code, output } = await run(cwd);

    expect([code, output]).toEqual([
      1,
      [
        "DATABASE_URL has no database at storage/development.sqlite3: run `arbor migrate` first",
        "Wrote nothing to src/db/schema.ts",
      ].join("\n"),
    ]);
    expect(existsSync(join(cwd, "storage"))).toBe(false);
  });

  test("names the latest migration by number, not by text, as versions sort", async () => {
    const cwd = writeSqliteProject(scratch("sqlite-schema-", true), undefined, {
      "migrations/9_create_users.sql": createUsers,
      "migrations/10_add_name.sql": "ALTER TABLE users ADD COLUMN name TEXT;",
    });
    const both = `${createUsers}\nALTER TABLE users ADD COLUMN name TEXT;`;
    migratedFile(cwd, "storage/development.sqlite3", both, ["10", "9"]);

    const { code } = await run(cwd);

    expect(code).toBe(0);
    expect(schemaOf(cwd)).toContain("// Latest migration: 10_add_name.sql\n");
  });

  test("refuses pending migrations, naming them by file", async () => {
    const cwd = project();
    migratedFile(cwd, "storage/development.sqlite3", "", []);

    const { code, output } = await run(cwd);

    expect(code).toBe(1);
    expect(output).toContain("20261108090503_create_users.sql");
    expect(output).toContain("arbor migrate");
  });

  // An entry's datetimeStorage reads its INTEGER timestamps as Unix times (#915).
  test("with datetimeStorage, an INTEGER …_at column is a datetime kept that way; other columns are as they were", async () => {
    const createEvents = `CREATE TABLE events (
      id INTEGER PRIMARY KEY, happened_at INTEGER NOT NULL DEFAULT 0, "seenAt" INTEGER,
      archived_at DATETIME, attempts INTEGER, published_at TEXT
    );`;
    const cwd = writeSqliteProject(
      scratch("sqlite-schema-", true),
      { DATABASE_URL: { datetimeStorage: "unixMilliseconds" } },
      { "migrations/20261108090503_create_events.sql": createEvents },
    );
    migratedFile(cwd, "storage/development.sqlite3", createEvents, ["20261108090503"]);

    const { code, output } = await run(cwd);

    expect([code, output]).toEqual([
      0,
      [
        "Wrote src/db/schema.ts (1 table) from migrations/",
        "Wrote src/models/application-record.ts",
      ].join("\n"),
    ]);
    const schema = schemaOf(cwd);
    expect(schema).toContain(
      'happenedAt: { type: "datetime", null: false, storage: "unixMilliseconds" },',
    );
    expect(schema).toContain(
      'seenAt: { type: "datetime", column: "seenAt", storage: "unixMilliseconds" },',
    );
    expect(schema).toContain('archivedAt: "datetime",');
    expect(schema).toContain('attempts: "integer",');
    expect(schema).toContain('publishedAt: "datetime",');
    expect(schema).toContain('  datetimeStorage: "unixMilliseconds",\n');
  });

  test("with datetimeStorage, an INTEGER …_at column in a composite key is a datetime (#650)", async () => {
    const createReadings = `CREATE TABLE readings (
      device_id INTEGER NOT NULL, read_at INTEGER NOT NULL, PRIMARY KEY (device_id, read_at)
    );`;
    const cwd = writeSqliteProject(
      scratch("sqlite-schema-", true),
      { DATABASE_URL: { datetimeStorage: "unixMilliseconds" } },
      { "migrations/20261108090503_create_readings.sql": createReadings },
    );
    migratedFile(cwd, "storage/development.sqlite3", createReadings, ["20261108090503"]);

    await run(cwd);

    expect(schemaOf(cwd)).toContain(
      'readAt: { type: "datetime", null: false, storage: "unixMilliseconds" },',
    );
  });

  // The app's driver, named in its entry, is the one its Models open the file with.
  test("writes the entry's driver into the factory", async () => {
    const cwd = project({ DATABASE_URL: { driver: "better-sqlite3" } });
    migratedFile(cwd, "storage/development.sqlite3", createUsers, ["20261108090503"]);

    await run(cwd);

    expect(schemaOf(cwd)).toContain(
      'adapter: sqlite({ binding: "DATABASE_URL", driver: "better-sqlite3" }),',
    );
  });

  test.each([
    [{ path: 3 }, "databases.DATABASE_URL.path isn't a string"],
    [{ migrationsDir: false }, "databases.DATABASE_URL.migrationsDir isn't a string"],
    [
      { driver: "sqlite3" },
      'databases.DATABASE_URL.driver is "sqlite3", which isn\'t "node:sqlite" or "better-sqlite3"',
    ],
  ])("refuses the entry %j", async (entry, error) => {
    const cwd = project({ DATABASE_URL: entry });

    const { code, output } = await run(cwd);

    expect([code, output]).toEqual([1, `arbor.jsonc: ${error}`]);
  });
});

// The command always reaches the file through node:sqlite, so a Node without it is refused up front.
describe("the /sqlite plugin", () => {
  test("refuses a Node without node:sqlite, before anything is read", async () => {
    const builtin = process.getBuiltinModule.bind(process);
    const spy = vi
      .spyOn(process, "getBuiltinModule")
      .mockImplementation(((id: string) =>
        id === "node:sqlite" ? undefined : builtin(id)) as never);
    const cwd = project();

    try {
      expect(cli.unsupported?.()).toBe(
        "The SQLite adapter needs Node 24.16 or later (26.1 on Node 26), for node:sqlite " +
          `(this is Node ${process.versions.node})`,
      );
      expect(await run(cwd)).toEqual({ code: 1, output: cli.unsupported?.() });
    } finally {
      spy.mockRestore();
    }
  });
  // Before them, node:sqlite cuts a text value at its first NUL when it reads it (#695).
  test.each(["22.22.0", "24.15.0", "25.9.0", "26.0.0"])(
    "refuses Node %s, which has node:sqlite but reads text short",
    (node) => {
      expect(withProcessVersions({ node }, () => cli.unsupported?.())).toBe(
        `The SQLite adapter needs Node 24.16 or later (26.1 on Node 26), for node:sqlite (this is Node ${node})`,
      );
    },
  );

  test.each(["24.16.0", "26.1.0", "27.0.0"])("runs on Node %s", (node) => {
    expect(withProcessVersions({ node }, () => cli.unsupported?.())).toBeUndefined();
  });
});
