import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { createConnection } from "mysql2/promise";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vite-plus/test";
import { runMigrate } from "../../../packages/arbor/cli/migrate/command.ts";
import { openMysqlDatabase, type MysqlDatabase } from "../../support/mysql.ts";
import { writeMysqlProject, type MysqlDatabases } from "../../support/mysql-project.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();

const createUsers = {
  "migrations/20261108090503_create_users.sql":
    "CREATE TABLE users (id CHAR(36) PRIMARY KEY, email VARCHAR(255) NOT NULL) DEFAULT CHARSET=utf8mb4;",
  "migrations/20261108090504_add_name_to_users.sql":
    "ALTER TABLE users ADD COLUMN name VARCHAR(255);",
};

/** Runs `migrate` with these options, as from a pipe: its code, what it printed, and its lines. */
async function migrated(cwd: string, options: object = {}) {
  const output = new PassThrough();
  let printed = "";
  output.on("data", (chunk: Buffer) => (printed += chunk.toString()));
  const lines: string[] = [];
  const io = { input: new PassThrough(), output, terminal: false };
  const code = await runMigrate({ cwd, ...options }, (line) => lines.push(line), io);
  return { code, printed, lines };
}

// `arbor migrate` applies a /mysql database's pending migrations itself, on the core's runner (#700).
describe("migrate, on /mysql", () => {
  let database: MysqlDatabase;
  let name: string;
  beforeAll(async () => {
    database = await openMysqlDatabase([]);
    name = new URL(database.url).pathname.slice(1);
  });
  afterAll(() => database.dispose());
  afterEach(async () => {
    const [rows] = await database.pool.query(
      "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()",
    );
    for (const { name: table } of rows as { name: string }[]) {
      await database.pool.query(`DROP TABLE IF EXISTS \`${table}\``);
    }
  });

  /** A project whose one database is this one, by url, with these migrations. */
  const project = (files: Record<string, string>, databases?: MysqlDatabases) =>
    writeMysqlProject(
      scratch("mysql-migrate-", true),
      databases ?? { DB: { url: database.url } },
      files,
    );

  /** The versions the runner recorded, in order. */
  async function versions(): Promise<unknown[]> {
    const [rows] = await database.pool.query(
      "SELECT version FROM schema_migrations ORDER BY version",
    );
    return (rows as { version: string }[]).map((row) => row.version);
  }

  /** A table's columns, in order. */
  async function columns(table: string): Promise<string[]> {
    const [rows] = await database.pool.query(
      "SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION",
      [table],
    );
    return (rows as { name: string }[]).map((row) => row.name);
  }

  const described = () => `Local database DB (${name} on 127.0.0.1)`;

  test("applies the pending migrations in order, records each one's version, then writes the schema", async () => {
    const cwd = project(createUsers);

    const { code, printed, lines } = await migrated(cwd);

    expect([code, printed]).toEqual([
      0,
      [
        described(),
        "Applied 20261108090503_create_users.sql",
        "Applied 20261108090504_add_name_to_users.sql",
        "",
      ].join("\n"),
    ]);
    expect(await versions()).toEqual(["20261108090503", "20261108090504"]);
    expect(await columns("users")).toEqual(["id", "email", "name"]);
    expect(lines).toEqual([
      "Wrote src/db/schema.ts (1 table) from migrations/",
      "Wrote src/models/application-record.ts",
    ]);
    expect(readFileSync(join(cwd, "src/db/schema.ts"), "utf8")).toContain(
      'mysql({ binding: "DB" })',
    );
  });

  // For migrations another tool ran (#903).
  test("--mark-applied records each pending migration as applied without running it", async () => {
    const [create, addName] = Object.values(createUsers);
    const cwd = project({
      "migrations/0000_create_users.sql": create!,
      "migrations/0001_add_name_to_users.sql": addName!,
    });
    for (const sql of [create!, addName!]) await database.pool.query(sql);

    const marked = await migrated(cwd, { markApplied: true });
    const again = await migrated(cwd, { markApplied: true });

    expect([marked.code, marked.printed]).toEqual([
      0,
      `${described()}\nMarked 0000_create_users.sql as applied\nMarked 0001_add_name_to_users.sql as applied\n`,
    ]);
    expect(await versions()).toEqual(["0", "1"]);
    expect(marked.lines).toContain("Wrote src/db/schema.ts (1 table) from migrations/");
    expect(again.printed).toBe(`${described()}\nNo migrations to mark\n`);
  });

  // A record of another tool's migrations written by hand, as before --mark-applied (#902).
  test("applies none of the migrations another tool applied, once their versions are recorded", async () => {
    const [create, addName] = Object.values(createUsers);
    const cwd = project({
      "migrations/0000_create_users.sql": create!,
      "migrations/0001_add_name_to_users.sql": addName!,
    });
    for (const sql of [
      create!,
      addName!,
      "CREATE TABLE schema_migrations (version VARCHAR(255) CHARACTER SET utf8mb4 PRIMARY KEY)",
      "INSERT INTO schema_migrations (version) VALUES ('0'), ('1')",
    ]) {
      await database.pool.query(sql);
    }

    const { code, printed } = await migrated(cwd);

    expect([code, printed]).toEqual([0, `${described()}\nNo migrations to apply\n`]);
  });

  test("records versions in a VARCHAR(255) key, and has nothing to do the second time", async () => {
    const cwd = project(createUsers);
    await migrated(cwd);

    expect((await migrated(cwd)).printed).toBe(`${described()}\nNo migrations to apply\n`);
    const [rows] = await database.pool.query(
      "SELECT COLUMN_TYPE AS type, COLUMN_KEY AS `key` FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'schema_migrations'",
    );
    expect(rows).toEqual([{ type: "varchar(255)", key: "PRI" }]);
  });

  test("a data change that fails is rolled back, with its version, and the ones after it don't run", async () => {
    const cwd = project({
      "migrations/1_create_users.sql": "CREATE TABLE users (id INT PRIMARY KEY);",
      "migrations/2_seed_users.sql":
        "INSERT INTO users (id) VALUES (1);\nINSERT INTO users (id) VALUES (1);",
      "migrations/3_add_name.sql": "ALTER TABLE users ADD COLUMN name VARCHAR(255);",
    });

    const { code, printed } = await migrated(cwd);

    expect(code).toBe(1);
    expect(printed).toContain("\n2_seed_users.sql failed at statement 2 of 2: Duplicate entry");
    expect(printed).not.toContain("are applied");
    expect(await versions()).toEqual(["1"]);
    const [rows] = await database.pool.query("SELECT id FROM users");
    expect(rows).toEqual([]);
    expect(await columns("users")).toEqual(["id"]);
  });

  test("a schema change that fails says which statements MySQL kept, and records nothing", async () => {
    const cwd = project({
      "migrations/20261130_add_sku.sql": [
        "CREATE TABLE products (id INT PRIMARY KEY);",
        "ALTER TABLE products ADD COLUMN sku VARCHAR(40);",
        "ALTER TABLE products ADD COLUMN sku VARCHAR(40);",
        "ALTER TABLE products ADD COLUMN price INT;",
      ].join("\n"),
    });

    const { code, printed } = await migrated(cwd);

    expect(code).toBe(1);
    expect(printed.split("\n")[1]).toBe(
      "20261130_add_sku.sql failed at statement 3 of 4: Duplicate column name 'sku'. MySQL commits schema changes as they run, so statements 1–2 are applied and the migration isn't recorded. Undo them or finish the migration by hand, then run migrate again.",
    );
    expect(await columns("products")).toEqual(["id", "sku"]);
    expect(await versions()).toEqual([]);
  });

  test("one statement kept is named alone", async () => {
    const cwd = project({
      "migrations/1_create.sql":
        "CREATE TABLE products (id INT PRIMARY KEY);\nCREATE TABLE products (id INT PRIMARY KEY);",
    });

    const { printed } = await migrated(cwd);

    expect(printed).toContain(
      "1_create.sql failed at statement 2 of 2: Table 'products' already exists. MySQL commits schema changes as they run, so statement 1 is applied and the migration isn't recorded.",
    );
  });

  test("splits statements as the mysql client does, honouring DELIMITER, so a trigger runs", async () => {
    const cwd = project({
      "migrations/1_create.sql": [
        "-- a comment; with a semicolon",
        "CREATE TABLE counts (id INT PRIMARY KEY, note VARCHAR(40) DEFAULT 'a;b', n INT DEFAULT 0);",
        "/* another; one */",
        "DELIMITER $$",
        "CREATE TRIGGER counts_before BEFORE INSERT ON counts FOR EACH ROW",
        "BEGIN",
        "  SET NEW.n = NEW.n + 1;",
        "  SET NEW.note = CONCAT(NEW.note, ';');",
        "END$$",
        "DELIMITER ;",
        "INSERT INTO counts (id) VALUES (1);",
      ].join("\n"),
    });

    expect((await migrated(cwd)).code).toBe(0);
    const [rows] = await database.pool.query("SELECT note, n FROM counts");
    expect(rows).toEqual([{ note: "a;b;", n: 1 }]);
  });

  test("runs a dump's executable comments, which the server reads as code", async () => {
    const cwd = project({
      "migrations/1_create.sql": [
        "/*!40101 SET NAMES utf8mb4 */;",
        "CREATE TABLE counts (id INT PRIMARY KEY, n INT DEFAULT 0);",
        "/*!40000 INSERT INTO counts (id) VALUES (1) */;",
        "DELIMITER ;;",
        "/*!50003 CREATE*/ /*!50003 TRIGGER counts_before BEFORE INSERT ON counts FOR EACH ROW SET NEW.n = 7 */;;",
        "DELIMITER ;",
        "INSERT INTO counts (id) VALUES (2);",
      ].join("\n"),
    });

    expect((await migrated(cwd)).code).toBe(0);
    const [rows] = await database.pool.query("SELECT id, n FROM counts ORDER BY id");
    expect(rows).toEqual([
      { id: 1, n: 0 },
      { id: 2, n: 7 },
    ]);
  });

  test("refuses while another migrate holds the database's lock", async () => {
    const holder = await createConnection({ uri: database.url });
    try {
      await holder.query("SELECT GET_LOCK(CONCAT('arbor migrate ', DATABASE()), 0)");
      const cwd = project(createUsers);

      const { code, printed } = await migrated(cwd);

      expect([code, printed]).toEqual([
        1,
        `${described()}\nAnother migrate is running on this database; run it again once that one's done\n`,
      ]);
    } finally {
      await holder.end();
    }
  });

  test("a migration with its own COMMIT or START TRANSACTION is refused before any runs", async () => {
    const cwd = project({
      "migrations/1_create.sql": "CREATE TABLE a (id INT PRIMARY KEY);",
      "migrations/2_seed.sql":
        "START TRANSACTION;\nINSERT INTO a VALUES (1);\nCOMMIT;\n-- BEGIN in a comment",
    });

    const { code, printed } = await migrated(cwd);

    expect([code, printed]).toEqual([
      1,
      "2_seed.sql has its own START TRANSACTION; leave out BEGIN, COMMIT and ROLLBACK, since migrate runs each migration in a transaction of its own\n",
    ]);
    expect(await columns("a")).toEqual([]);
  });

  test("--remote --yes migrates the remoteUrl, writing no schema", async () => {
    const cwd = project(createUsers, { DB: { remoteUrl: "${SHOP_REMOTE_URL}" } });
    process.env["SHOP_REMOTE_URL"] = database.url;
    try {
      const { code, printed, lines } = await migrated(cwd, { remote: true, yes: true });

      expect(code).toBe(0);
      expect(printed).toContain(`Remote database DB (${name} on 127.0.0.1)`);
      expect(lines).toEqual([]);
      expect(await versions()).toEqual(["20261108090503", "20261108090504"]);
    } finally {
      delete process.env["SHOP_REMOTE_URL"];
    }
  });
});

// GET_LOCK's name is at most 64 characters, so a long database's name is hashed in it (#700).
describe("migrate's lock, on a database with a long name", () => {
  const long = `arbor_${"x".repeat(54)}`;
  let admin: Awaited<ReturnType<typeof createConnection>>;
  let url: string;
  beforeAll(async () => {
    const server = new URL(process.env["MYSQL_URL"] || process.env["MARIADB_URL"]!);
    admin = await createConnection({ uri: server.toString() });
    await admin.query(`CREATE DATABASE ${long}`);
    server.pathname = `/${long}`;
    url = server.toString();
  });
  afterAll(async () => {
    await admin.query(`DROP DATABASE ${long}`);
    await admin.end();
  });

  test("is named for the database's hash, and held as any other", async () => {
    const holder = await createConnection({ uri: url });
    try {
      await holder.query(
        "SELECT GET_LOCK(CONCAT('arbor migrate ', LEFT(SHA2(DATABASE(), 256), 40)), 0)",
      );
      const cwd = writeMysqlProject(scratch("mysql-migrate-", true), { DB: { url } }, createUsers);

      const { code, printed } = await migrated(cwd);

      expect(code).toBe(1);
      expect(printed).toContain("Another migrate is running on this database");
    } finally {
      await holder.end();
    }
  });
});
