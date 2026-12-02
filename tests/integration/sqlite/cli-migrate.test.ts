import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vite-plus/test";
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

  // Another run's migration, still open when this run read the versions, is applied once.
  test("skips a migration another run applied while this one waited for its turn", async () => {
    const cwd = project({
      "migrations/1_users.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY);",
      "migrations/2_posts.sql": "CREATE TABLE posts (id INTEGER PRIMARY KEY);",
    });
    mkdirSync(join(cwd, "storage"));
    inFile(cwd, (database) => {
      database.exec("PRAGMA journal_mode = WAL");
      database.exec("CREATE TABLE schema_migrations (version TEXT PRIMARY KEY)");
    });
    // The other run holds the write lock with 1_users.sql applied, and commits a second later.
    const other = spawn(process.execPath, [
      "--no-warnings",
      "--input-type=module",
      "-e",
      `import { DatabaseSync } from "node:sqlite";
      const database = new DatabaseSync(${JSON.stringify(join(cwd, "storage/development.sqlite3"))});
      database.exec("BEGIN IMMEDIATE");
      database.exec("CREATE TABLE users (id INTEGER PRIMARY KEY)");
      database.exec("INSERT INTO schema_migrations (version) VALUES ('1')");
      console.log("holding");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
      database.exec("COMMIT");`,
    ]);
    await once(other.stdout, "data");

    const { code, printed } = await migrated(cwd);
    await once(other, "exit");

    expect([code, printed]).toEqual([0, `${local}\nApplied 2_posts.sql\n`]);
    expect(versions(cwd)).toEqual(["1", "2"]);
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
