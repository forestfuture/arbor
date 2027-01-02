import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import type { SchemaResult } from "../../../packages/arbor/cli/for-adapters.ts";
import { schemaOn } from "../../../packages/arbor/cli/adapters/mysql/schema.ts";
import { runSchema } from "../../../packages/arbor/cli/schema/command.ts";
import { integrationServer, openMysqlDatabase, type MysqlDatabase } from "../../support/mysql.ts";
import { writeMysqlProject } from "../../support/mysql-project.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();

/**
 * The tables a migrated database has, as `arbor schema` reads them: the statements run in a
 * database of their own, then read from its information_schema.
 */
async function read(...statements: string[]): Promise<SchemaResult> {
  const database = await openMysqlDatabase([]);
  try {
    for (const sql of statements) await database.pool.query(sql);
    const query = async (sql: string, values: readonly unknown[] = []) =>
      (await database.pool.query(sql, [...values]))[0] as Record<string, unknown>[];
    return await schemaOn(query, "schema_migrations");
  } finally {
    await database.dispose();
  }
}

/** The tables read, or the errors joined, for short assertions. */
async function tablesOf(...statements: string[]) {
  const result = await read(...statements);
  if (!result.ok) throw new Error(result.errors.join("\n"));
  return result;
}

// /mysql's schema is read from the migrated database's information_schema (#700), on MySQL and
// MariaDB alike: which one it is (VERSION()) tells how it writes a default.
describe("a migrated MySQL database's tables", () => {
  test("each column's type, nullability and literal default, in column order", async () => {
    const { tables } = await tablesOf(`
      CREATE TABLE users (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        email VARCHAR(255) NOT NULL,
        name VARCHAR(40) DEFAULT 'it''s',
        nickname VARCHAR(40) DEFAULT '',
        bio TEXT,
        age INT DEFAULT -1,
        \`rank\` SMALLINT DEFAULT 0,
        born_in YEAR,
        score DOUBLE DEFAULT 1.5,
        ratio FLOAT,
        is_admin BOOLEAN NOT NULL DEFAULT FALSE,
        is_active TINYINT(1) DEFAULT 1,
        level TINYINT DEFAULT 3,
        settings JSON,
        notes LONGTEXT CHECK (json_valid(notes)),
        born_on DATE,
        joined_on DATE DEFAULT '2026-01-02',
        today DATE DEFAULT (CURRENT_DATE),
        wakes_at TIME(6) DEFAULT '07:30:00',
        balance DECIMAL(10, 2) DEFAULT 1.555,
        seen_at DATETIME(6) DEFAULT '2026-01-02 03:04:05.123000',
        created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        stamped_at TIMESTAMP NULL,
        avatar LONGBLOB,
        token CHAR(36),
        \`displayName\` VARCHAR(40)
      ) DEFAULT CHARSET=utf8mb4`);

    expect(tables).toEqual([
      {
        name: "users",
        exportName: "users",
        primaryKey: "id",
        keyType: "BIGINT",
        attributes: {
          id: { type: "integer", null: false },
          email: { type: "string", null: false },
          name: { type: "string", default: { literal: "it's" } },
          nickname: { type: "string", default: { literal: "" } },
          bio: { type: "string" },
          age: { type: "integer", default: { literal: -1 } },
          rank: { type: "integer", default: { literal: 0 } },
          bornIn: { type: "integer" },
          score: { type: "real", default: { literal: 1.5 } },
          ratio: { type: "real" },
          isAdmin: { type: "boolean", null: false, default: { literal: false } },
          isActive: { type: "boolean", default: { literal: true } },
          level: { type: "integer", default: { literal: 3 } },
          settings: { type: "json" },
          notes: { type: "json" },
          bornOn: { type: "date" },
          joinedOn: { type: "date", default: { literal: "2026-01-02" } },
          today: { type: "date" },
          wakesAt: { type: "time", default: { literal: "07:30:00" } },
          balance: { type: "decimal", precision: 10, scale: 2, default: { literal: "1.56" } },
          seenAt: { type: "datetime", default: { date: "2026-01-02T03:04:05.123Z" } },
          createdAt: { type: "datetime", null: false },
          stampedAt: { type: "datetime" },
          avatar: { type: "binary" },
          token: { type: "string" },
          displayName: { type: "string", column: "displayName" },
        },
      },
    ]);
  });

  test("a string written as an expression default is read as the column's literal (#679)", async () => {
    const { tables } = await tablesOf(`
      CREATE TABLE settings (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        body LONGTEXT DEFAULT ('it''s C:\\\\'),
        tags JSON DEFAULT ('[]'),
        count INT DEFAULT ('5'),
        starts_at DATETIME(6) DEFAULT ('2026-01-02 03:04:05'),
        today DATE DEFAULT (CURRENT_DATE),
        place LONGTEXT DEFAULT ('café')
      ) DEFAULT CHARSET=utf8mb4`);

    const mariadb = integrationServer() === "MARIADB_URL";
    expect(tables[0]!.attributes).toEqual({
      id: { type: "integer", null: false },
      body: { type: "string", default: { literal: "it's C:\\" } },
      tags: { type: "json", default: { literal: [] } },
      count: { type: "integer", default: { literal: 5 } },
      startsAt: { type: "datetime", default: { date: "2026-01-02T03:04:05.000Z" } },
      today: { type: "date" },
      // MySQL's catalog garbles text past ASCII in an expression, so it stays with the server.
      place: mariadb ? { type: "string", default: { literal: "café" } } : { type: "string" },
    });
  });

  test("an ENUM, or a column checked IN a list of strings, is a generated enum (#64)", async () => {
    const { tables } = await tablesOf(`
      CREATE TABLE posts (
        id BIGINT PRIMARY KEY,
        status ENUM('draft', 'it''s', 'c (d)') NOT NULL DEFAULT 'draft',
        kind VARCHAR(20) CHECK (kind IN ('a  b', 'it''s')),
        tone VARCHAR(20) CHECK (tone IS NULL OR tone IN ('p', 'q')),
        mood VARCHAR(20) CHECK (mood NOT IN ('p')),
        one VARCHAR(20) CHECK (one IN ('only')),
        twice VARCHAR(20) CHECK (twice IN ('x', 'y')),
        CHECK (twice IN ('x'))
      )`);
    const generated = (names: string[]) => ({ enum: names, scopes: false, instanceMethods: false });

    expect(tables[0]!.attributes).toEqual({
      id: { type: "integer", null: false },
      status: {
        type: "string",
        null: false,
        default: { literal: "draft" },
        ...generated(["draft", "it's", "c (d)"]),
      },
      kind: { type: "string", ...generated(["a  b", "it's"]) },
      tone: { type: "string", ...generated(["p", "q"]) },
      mood: { type: "string" },
      one: { type: "string" },
      twice: { type: "string" },
    });
  });

  test("a CHAR or VARCHAR key is made in code, unless it has a literal default; tables are alphabetical", async () => {
    const { tables } = await tablesOf(
      "CREATE TABLE posts (id CHAR(36) PRIMARY KEY, title VARCHAR(255))",
      "CREATE TABLE codes (code VARCHAR(20) PRIMARY KEY DEFAULT 'none')",
    );

    expect(tables.map((table) => [table.name, table.keyType, table.attributes])).toEqual([
      [
        "codes",
        "VARCHAR(20)",
        { code: { type: "string", null: false, default: { literal: "none" } } },
      ],
      [
        "posts",
        "CHAR(36)",
        { id: { type: "string", null: false, generateId: true }, title: { type: "string" } },
      ],
    ]);
  });

  test("an INT key's type, as a column that references it would declare it", async () => {
    const { tables } = await tablesOf(
      "CREATE TABLE a (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY)",
    );

    expect(tables[0]!.keyType).toBe("INT UNSIGNED");
  });

  // The command puts them in the order they're applied when it matches them to their files.
  test("the versions the runner's table records; none with no table yet", async () => {
    const { applied } = await tablesOf(
      "CREATE TABLE schema_migrations (version VARCHAR(255) PRIMARY KEY)",
      "INSERT INTO schema_migrations VALUES ('20261108090503'), ('9'), ('10')",
    );

    expect(new Set(applied)).toEqual(new Set(["9", "10", "20261108090503"]));
    expect((await tablesOf("CREATE TABLE a (id BIGINT PRIMARY KEY)")).applied).toEqual([]);
  });

  test("leaves out the migrations table and views", async () => {
    const { tables } = await tablesOf(
      "CREATE TABLE schema_migrations (version VARCHAR(255) PRIMARY KEY)",
      "CREATE TABLE users (id BIGINT PRIMARY KEY)",
      "CREATE VIEW active_users AS SELECT id FROM users",
    );

    expect(tables.map((table) => table.name)).toEqual(["users"]);
  });

  test("a type no attribute holds is read as a string, with a note", async () => {
    const result = await tablesOf(
      "CREATE TABLE hosts (id BIGINT PRIMARY KEY, flags SET('a', 'b'))",
    );

    expect(result.tables[0]!.attributes.flags).toEqual({ type: "string" });
    expect(result.notes).toEqual([
      "hosts.flags: is set('a','b'), so it's read as a string; override it in its Model if it holds another type",
    ]);
  });

  test("a composite primary key is its attributes, in the key's order, and only its id is generated", async () => {
    const { tables, notes } = await tablesOf(
      "CREATE TABLE orders (id CHAR(36), note VARCHAR(40), shop_id CHAR(36), PRIMARY KEY (shop_id, id))",
    );

    expect(tables[0]!.primaryKey).toEqual(["shopId", "id"]);
    expect(tables[0]!.attributes).toEqual({
      id: { type: "string", null: false, generateId: true },
      note: { type: "string" },
      shopId: { type: "string", null: false },
    });
    expect(notes).toEqual([]);
  });

  test("a table without a primary key is an error", async () => {
    const result = await read(
      "CREATE TABLE logs (line VARCHAR(255))",
      "CREATE TABLE seen (code VARCHAR(20) NOT NULL UNIQUE)",
    );

    expect(result).toEqual({
      ok: false,
      errors: [
        "logs: no primary key; Arbor needs one (id CHAR(36) PRIMARY KEY, or id BIGINT AUTO_INCREMENT PRIMARY KEY)",
        "seen: no primary key; Arbor needs one (id CHAR(36) PRIMARY KEY, or id BIGINT AUTO_INCREMENT PRIMARY KEY)",
      ],
      applied: [],
    });
  });
});

describe("a migrated MySQL database's indexes, read for comparison (#749)", () => {
  test("each index has its columns in order and whether it's unique, by its name", async () => {
    const { indexes } = await tablesOf(
      `CREATE TABLE sessions (
        id VARCHAR(64) PRIMARY KEY, token VARCHAR(255) UNIQUE, user_id VARCHAR(64), expires_at DATETIME(6)
      )`,
      "CREATE INDEX index_sessions_on_user_id ON sessions (user_id)",
      "CREATE UNIQUE INDEX by_user_and_expiry ON sessions (user_id, expires_at)",
    );

    expect(indexes).toEqual({
      sessions: [
        { name: "by_user_and_expiry", columns: ["user_id", "expires_at"], unique: true },
        { name: "index_sessions_on_user_id", columns: ["user_id"], unique: false },
        { name: "token", columns: ["token"], unique: true },
      ],
    });
  });

  // MariaDB has no index on an expression.
  test.skipIf(integrationServer() === "MARIADB_URL")(
    "an index on an expression isn't read",
    async () => {
      const { indexes } = await tablesOf(
        "CREATE TABLE sessions (id VARCHAR(64) PRIMARY KEY, token VARCHAR(255))",
        "CREATE INDEX lowered_tokens ON sessions ((lower(token)))",
      );

      expect(indexes).toEqual({ sessions: [] });
    },
  );
});

// `arbor schema` reads the database the entry's url names, never its remoteUrl (#700).
describe("arbor schema, on /mysql", () => {
  let database: MysqlDatabase;
  beforeAll(async () => {
    database = await openMysqlDatabase([]);
  });
  afterAll(() => database.dispose());

  test("writes src/db/schema.ts from the local database, naming the mysql adapter", async () => {
    await database.pool.query("CREATE TABLE users (id CHAR(36) PRIMARY KEY, email VARCHAR(255))");
    await database.pool.query("CREATE TABLE schema_migrations (version VARCHAR(255) PRIMARY KEY)");
    await database.pool.query("INSERT INTO schema_migrations VALUES ('20261108090503')");
    const cwd = writeMysqlProject(
      scratch("mysql-schema-", true),
      { DATABASE_URL: { url: database.url } },
      { "migrations/20261108090503_create_users.sql": "CREATE TABLE users (id CHAR(36));" },
    );
    const output: string[] = [];

    const code = await runSchema({ cwd }, (line) => output.push(line));

    expect([code, output]).toEqual([
      0,
      [
        "Wrote src/db/schema.ts (1 table) from migrations/",
        "Wrote src/models/application-record.ts",
      ],
    ]);
    const schema = readFileSync(join(cwd, "src/db/schema.ts"), "utf8");
    expect(schema).toContain('from "@forestfuture/arbor/mysql"');
    expect(schema).toContain('mysql({ binding: "DATABASE_URL" })');
    expect(schema).toContain("generateId: true");
  });

  test("says when it can't reach the server, never printing the connection string", async () => {
    const cwd = writeMysqlProject(
      scratch("mysql-schema-", true),
      { DATABASE_URL: { url: "mysql://root:secret@127.0.0.1:1/shop_development" } },
      { "migrations/1_create_users.sql": "CREATE TABLE users (id CHAR(36) PRIMARY KEY);" },
    );
    const output: string[] = [];

    const code = await runSchema({ cwd }, (line) => output.push(line));

    expect(code).toBe(1);
    expect(output.join("\n")).toMatch(
      /^Couldn't connect to 127\.0\.0\.1: .+; start the server, or create the database, then run `arbor migrate`/,
    );
    expect(output.join("\n")).not.toContain("secret");
  });
});
