import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { scratchDirs } from "../../support/scratch.ts";
import {
  migrateSqliteProject as migrated,
  writeSqliteProject,
} from "../../support/sqlite-project.ts";

const scratch = scratchDirs();

const createUsers = {
  "migrations/20261108090503_create_users.sql":
    "CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL);",
  "migrations/20261108090504_add_name_to_users.sql": "ALTER TABLE users ADD COLUMN name TEXT;",
};

/** A project on one database, on the default file, with these migrations. */
const project = (files: Record<string, string>) =>
  writeSqliteProject(scratch("sqlite-migrate-", true), { DATABASE_URL: {} }, files);

/** The project's database file, opened by the test, for `read`, then closed. */
function inFile<T>(cwd: string, read: (database: DatabaseSync) => T): T {
  const database = new DatabaseSync(join(cwd, "storage/development.sqlite3"));
  try {
    return read(database);
  } finally {
    database.close();
  }
}

/** The versions the runner recorded, in order. */
const versions = (cwd: string) =>
  inFile(cwd, (database) =>
    database
      .prepare("SELECT version FROM schema_migrations ORDER BY version")
      .all()
      .map((row) => row["version"]),
  );

/** The tables the file has, besides the record of migrations. */
const tables = (cwd: string) =>
  inFile(cwd, (database) =>
    database
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'schema_migrations' ORDER BY name",
      )
      .all()
      .map((row) => row["name"]),
  );

const local = "Local database DATABASE_URL (storage/development.sqlite3)";

// `arbor migrate` applies a /sqlite database's pending migrations itself, through node:sqlite (#694).
describe("migrate, on /sqlite", () => {
  test("creates the file and its folder in WAL mode, applies each migration, records it, then writes the schema", async () => {
    const cwd = project(createUsers);

    const { code, printed, lines } = await migrated(cwd);

    expect([code, printed]).toEqual([
      0,
      [
        local,
        "Applied 20261108090503_create_users.sql",
        "Applied 20261108090504_add_name_to_users.sql",
        "",
      ].join("\n"),
    ]);
    expect(versions(cwd)).toEqual(["20261108090503", "20261108090504"]);
    expect(inFile(cwd, (database) => database.prepare("PRAGMA journal_mode").get())).toEqual({
      journal_mode: "wal",
    });
    expect(lines).toEqual([
      "Wrote src/db/schema.ts (1 table) from migrations/",
      "Wrote src/models/application-record.ts",
    ]);
    expect(readFileSync(join(cwd, "src/db/schema.ts"), "utf8")).toContain('  name: "string",\n');
  });

  test("applies only what's pending, and leaves the schema when nothing is", async () => {
    const cwd = project(createUsers);
    await migrated(cwd);

    const again = await migrated(cwd);

    expect([again.code, again.printed, again.lines]).toEqual([
      0,
      `${local}\nNo migrations to apply\n`,
      [],
    ]);
  });

  // A record of another tool's migrations written by hand, as before --mark-applied (#902).
  test("applies none of the migrations another tool applied, once their versions are recorded", async () => {
    const cwd = project({
      "migrations/0000_create_users.sql": createUsers["migrations/20261108090503_create_users.sql"],
      "migrations/0001_add_name_to_users.sql":
        createUsers["migrations/20261108090504_add_name_to_users.sql"],
    });
    mkdirSync(join(cwd, "storage"));
    inFile(cwd, (database) => {
      database.exec(Object.values(createUsers).join("\n"));
      database.exec(
        "CREATE TABLE schema_migrations (version TEXT PRIMARY KEY);\n" +
          "INSERT INTO schema_migrations (version) VALUES ('0'), ('1');",
      );
    });

    const { code, printed } = await migrated(cwd);

    expect([code, printed]).toEqual([0, `${local}\nNo migrations to apply\n`]);
  });

  // For migrations another tool ran (#903).
  describe("--mark-applied", () => {
    /** A project whose file already has the tables another tool's 0000 and 0001 made, unrecorded. */
    function ranElsewhere() {
      const cwd = project({
        "migrations/0000_create_users.sql":
          createUsers["migrations/20261108090503_create_users.sql"],
        "migrations/0001_add_name_to_users.sql":
          createUsers["migrations/20261108090504_add_name_to_users.sql"],
      });
      mkdirSync(join(cwd, "storage"));
      inFile(cwd, (database) => database.exec(Object.values(createUsers).join("\n")));
      return cwd;
    }

    test("records each pending migration as applied without running it, then writes the schema", async () => {
      const cwd = ranElsewhere();

      const { code, printed, lines } = await migrated(cwd, { markApplied: true });

      expect([code, printed]).toEqual([
        0,
        [
          local,
          "Marked 0000_create_users.sql as applied",
          "Marked 0001_add_name_to_users.sql as applied",
          "",
        ].join("\n"),
      ]);
      expect(versions(cwd)).toEqual(["0", "1"]);
      expect(lines).toEqual([
        "Wrote src/db/schema.ts (1 table) from migrations/",
        "Wrote src/models/application-record.ts",
      ]);
      expect(await migrated(cwd)).toMatchObject({ printed: `${local}\nNo migrations to apply\n` });
    });

    test("leaves the migrations already recorded, and says when none is pending", async () => {
      const cwd = ranElsewhere();
      inFile(cwd, (database) =>
        database.exec(
          "CREATE TABLE schema_migrations (version TEXT PRIMARY KEY);\n" +
            "INSERT INTO schema_migrations (version) VALUES ('0');",
        ),
      );

      const first = await migrated(cwd, { markApplied: true });
      const again = await migrated(cwd, { markApplied: true });

      expect(first.printed).toBe(`${local}\nMarked 0001_add_name_to_users.sql as applied\n`);
      expect([again.code, again.printed, again.lines]).toEqual([
        0,
        `${local}\nNo migrations to mark\n`,
        [],
      ]);
    });

    test("refuses a file that isn't there, which nothing has migrated, rather than make it", async () => {
      const cwd = project(createUsers);

      const { code, printed } = await migrated(cwd, { markApplied: true });

      expect([code, printed]).toEqual([
        1,
        "DATABASE_URL has no database at storage/development.sqlite3: run `arbor migrate` first\n",
      ]);
      expect(existsSync(join(cwd, "storage/development.sqlite3"))).toBe(false);
    });
  });

  test("rolls a failed migration back with its record, and runs none after it", async () => {
    const cwd = project({
      "migrations/1_users.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY);",
      "migrations/2_posts.sql":
        "CREATE TABLE posts (id INTEGER PRIMARY KEY);\nINSERT INTO nowhere VALUES (1);",
      "migrations/3_tags.sql": "CREATE TABLE tags (id INTEGER PRIMARY KEY);",
    });

    const { code, printed } = await migrated(cwd);

    expect(code).toBe(1);
    expect(printed).toBe(
      `${local}\nApplied 1_users.sql\n2_posts.sql failed: no such table: nowhere\n`,
    );
    expect(versions(cwd)).toEqual(["1"]);
    expect(tables(cwd)).toEqual(["users"]);
  });

  // SQLite rebuilds a table to change it: create, copy, drop, rename. Its foreign keys are checked once it's done.
  test("passes a migration that rebuilds a table other tables reference", async () => {
    const cwd = project({
      "migrations/1_users.sql":
        "CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT);\n" +
        "CREATE TABLE posts (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users (id));\n" +
        "INSERT INTO users VALUES (1, 'jane@example.com');\n" +
        "INSERT INTO posts VALUES (1, 1);",
      "migrations/2_rebuild_users.sql":
        "CREATE TABLE new_users (id INTEGER PRIMARY KEY, email TEXT NOT NULL);\n" +
        "INSERT INTO new_users SELECT id, email FROM users;\n" +
        "DROP TABLE users;\n" +
        "ALTER TABLE new_users RENAME TO users;",
    });

    const { code, printed } = await migrated(cwd);

    expect([code, printed]).toEqual([
      0,
      `${local}\nApplied 1_users.sql\nApplied 2_rebuild_users.sql\n`,
    ]);
  });

  test("refuses a migration that leaves a foreign key broken", async () => {
    const cwd = project({
      "migrations/1_users.sql":
        "CREATE TABLE users (id INTEGER PRIMARY KEY);\n" +
        "CREATE TABLE posts (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users (id));",
      "migrations/2_orphan.sql": "INSERT INTO posts VALUES (1, 42);",
    });

    const { code, printed } = await migrated(cwd);

    expect(code).toBe(1);
    expect(printed).toContain(
      "2_orphan.sql failed: FOREIGN KEY constraint failed: posts row 1 references a missing users row",
    );
    expect(versions(cwd)).toEqual(["1"]);
  });

  test.each([
    ["BEGIN;\nCREATE TABLE users (id INTEGER PRIMARY KEY);\nCOMMIT;", "BEGIN"],
    ["CREATE TABLE users (id INTEGER PRIMARY KEY);\nend transaction;", "END TRANSACTION"],
    ["BEGIN IMMEDIATE TRANSACTION;\nCREATE TABLE users (id INTEGER PRIMARY KEY);", "BEGIN"],
    ["CREATE TABLE users (id INTEGER PRIMARY KEY);\n-- one more\n  ROLLBACK;", "ROLLBACK"],
  ])("refuses a migration with its own transaction control: %j", async (sql, found) => {
    const cwd = project({ "migrations/1_users.sql": sql });

    const { code, printed } = await migrated(cwd);

    expect([code, printed]).toEqual([
      1,
      `1_users.sql has its own ${found}; leave out BEGIN, COMMIT and ROLLBACK, since migrate runs each migration in a transaction of its own\n`,
    ]);
    expect(existsSync(join(cwd, "storage"))).toBe(false);
  });

  test("applies a trigger's BEGIN … END, and the words in strings, names and comments", async () => {
    const cwd = project({
      "migrations/1_users.sql": [
        "CREATE TABLE users (id INTEGER PRIMARY KEY, note TEXT DEFAULT 'begin; commit;', \"end\" TEXT);",
        "/* BEGIN; */ CREATE TABLE logs (id INTEGER PRIMARY KEY, body TEXT);",
        "SAVEPOINT tidy;",
        "CREATE TRIGGER users_logged AFTER INSERT ON users BEGIN",
        "  INSERT INTO logs (body) VALUES ('added');",
        "  UPDATE logs SET body = CASE WHEN body = 'x' THEN 'y' ELSE body END;",
        "END;",
        "ROLLBACK TO tidy;",
        "RELEASE tidy;",
        "CREATE TABLE tags (id INTEGER PRIMARY KEY);",
      ].join("\n"),
    });

    const { code } = await migrated(cwd);

    expect(code).toBe(0);
    expect(tables(cwd)).toEqual(["logs", "tags", "users"]);
  });

  test("refuses --remote, since a SQLite file has no remote database", async () => {
    const cwd = project(createUsers);

    const { code, printed, lines } = await migrated(cwd, { remote: true, yes: true });

    expect([code, printed, lines]).toEqual([1, "", ["SQLite has no remote database"]]);
    expect(existsSync(join(cwd, "storage"))).toBe(false);
  });

  test("refuses a schema_migrations that isn't a record of versions", async () => {
    const cwd = project(createUsers);
    mkdirSync(join(cwd, "storage"));
    inFile(cwd, (database) => database.exec("CREATE TABLE schema_migrations (name TEXT)"));

    const { code, printed } = await migrated(cwd);

    expect(code).toBe(1);
    expect(printed).toContain("schema_migrations has no version column");
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

// The file an entry's path names, as the library opens it, and the driver the command leaves to the app (#694).
describe("migrate, on /sqlite, finding the file", () => {
  test("migrates the file a file: URL names, as a ${NAME} in the path reads it", async () => {
    const cwd = writeSqliteProject(
      scratch("sqlite-migrate-", true),
      { DATABASE_URL: { path: "${DATABASE_URL}" } },
      createUsers,
    );
    const file = join(cwd, "db/shop.sqlite3");
    vi.stubEnv("DATABASE_URL", `file://${file}`);

    const { code, printed } = await migrated(cwd);

    expect([code, printed.split("\n")[0]]).toEqual([0, `Local database DATABASE_URL (${file})`]);
    const database = new DatabaseSync(file);
    expect(database.prepare("SELECT count(*) AS count FROM schema_migrations").get()).toEqual({
      count: 2,
    });
    database.close();
  });

  test("refuses a path that opens a database in memory, which the command can't keep", async () => {
    const cwd = writeSqliteProject(
      scratch("sqlite-migrate-", true),
      { DATABASE_URL: { path: "file:shop?mode=memory" } },
      createUsers,
    );

    const { code, printed } = await migrated(cwd);

    expect([code, printed]).toEqual([
      1,
      "DATABASE_URL's path opens a database in memory, not a file\n",
    ]);
  });

  test("refuses a file: URL on another host, naming the binding", async () => {
    const cwd = writeSqliteProject(
      scratch("sqlite-migrate-", true),
      { DATABASE_URL: { path: "file://elsewhere/shop.sqlite3" } },
      createUsers,
    );

    const { code, printed } = await migrated(cwd);

    expect(code).toBe(1);
    expect(printed).toMatch(/^DATABASE_URL's path is a file: URL that names no file here: /);
  });

  // better-sqlite3 isn't installed here, so the run shows the command never loads it.
  test("migrates through node:sqlite whatever driver the entry names for the app", async () => {
    const cwd = writeSqliteProject(
      scratch("sqlite-migrate-", true),
      { DATABASE_URL: { driver: "better-sqlite3" } },
      createUsers,
    );

    const { code } = await migrated(cwd);

    expect(code).toBe(0);
    expect(versions(cwd)).toEqual(["20261108090503", "20261108090504"]);
  });
});
