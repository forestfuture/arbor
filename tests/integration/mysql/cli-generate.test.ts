import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";
import { runGenerate } from "../../../packages/arbor/cli/generate/command.ts";
import { runMigrate } from "../../../packages/arbor/cli/migrate/command.ts";
import { cli } from "../../../packages/arbor/cli/adapters/mysql/plugin.ts";
import type { ColumnArg } from "../../../packages/arbor/cli/generate/columns.ts";
import { integrationServer, openMysqlDatabase, type MysqlDatabase } from "../../support/mysql.ts";
import { writeMysqlProject } from "../../support/mysql-project.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();

/** Runs a generator (`g model …` or `g migration …`), collecting what it prints. */
async function generate(
  cwd: string,
  args: string[],
  options: { integerId?: boolean; timestamps?: boolean; primaryKey?: string } = {},
) {
  const [kind, name, ...columns] = args as ["model" | "migration", string, ...string[]];
  const output: string[] = [];
  const code = await runGenerate({ cwd, kind, name, columns, ...options }, (line) =>
    output.push(line),
  );
  return { code, output: output.join("\n") };
}

/** Applies the project's pending migrations, which writes its schema, or throws what it printed. */
async function migrate(cwd: string): Promise<void> {
  const said: string[] = [];
  const output = new PassThrough();
  output.on("data", (chunk: Buffer) => said.push(chunk.toString()));
  const io = { input: new PassThrough(), output, terminal: false };
  const code = await runMigrate({ cwd }, (line) => said.push(`${line}\n`), io);
  if (code !== 0) throw new Error(said.join(""));
}

const read = (cwd: string, path: string) => readFileSync(join(cwd, path), "utf8");

// `g model` and `g migration` on a /mysql project (#700).
describe("the generators, on /mysql", () => {
  let database: MysqlDatabase;
  beforeAll(async () => {
    database = await openMysqlDatabase([]);
  });
  afterAll(() => database.dispose());
  // Migrations are named for the UTC second they're written in, so the clock is set.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-08T09:05:03Z"));
  });
  afterEach(async () => {
    vi.useRealTimers();
    await database.pool.query("SET FOREIGN_KEY_CHECKS = 0");
    const [rows] = await database.pool.query(
      "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()",
    );
    for (const { name } of rows as { name: string }[]) {
      await database.pool.query(`DROP TABLE IF EXISTS \`${name}\``);
    }
    await database.pool.query("SET FOREIGN_KEY_CHECKS = 1");
  });

  const project = () =>
    writeMysqlProject(scratch("mysql-generate-", true), { DB: { url: database.url } });

  test("g model writes MySQL's migration, with a key made in code, which arbor migrate applies", async () => {
    const cwd = project();

    const { code, output } = await generate(cwd, [
      "model",
      "Product",
      "name:string!",
      "price:decimal",
      "order:integer",
      "tags:json",
    ]);

    expect([code, output.split("\n")[0]]).toEqual([
      0,
      "Wrote migrations/20261108090503_create_products.sql",
    ]);
    expect(read(cwd, "migrations/20261108090503_create_products.sql")).toBe(
      [
        "CREATE TABLE `products` (",
        "  `id` CHAR(36) PRIMARY KEY,",
        "  `name` VARCHAR(255) NOT NULL,",
        "  `price` DECIMAL(65, 30),",
        "  `order` BIGINT,",
        "  `tags` JSON,",
        "  `created_at` DATETIME(6) NOT NULL,",
        "  `updated_at` DATETIME(6) NOT NULL",
        ") DEFAULT CHARSET=utf8mb4;",
        "",
      ].join("\n"),
    );
    await migrate(cwd);
    const schema = read(cwd, "src/db/schema.ts");
    expect(schema).toContain('id: { type: "string", null: false, generateId: true },');
    expect(schema).toContain('price: { type: "decimal", precision: 65, scale: 30 },');
    expect(schema).toContain('order: "integer",');
    expect(schema).toContain('tags: "json",');
  });

  test("--primary-key makes the columns it names the key, with their foreign keys after it (#650)", async () => {
    const cwd = project();
    await generate(cwd, ["model", "Shop"], { integerId: true });
    await migrate(cwd);

    await generate(cwd, ["model", "Order", "code:string", "shop:references"], {
      primaryKey: "shop_id,code",
      timestamps: false,
    });

    expect(read(cwd, "migrations/20261108090504_create_orders.sql")).toBe(
      [
        "CREATE TABLE `orders` (",
        "  `code` VARCHAR(255) NOT NULL,",
        "  `shop_id` BIGINT NOT NULL,",
        "  PRIMARY KEY (`shop_id`, `code`),",
        "  CONSTRAINT `fk_orders_shop_id` FOREIGN KEY (`shop_id`) REFERENCES `shops` (`id`)",
        ") DEFAULT CHARSET=utf8mb4;",
        "",
      ].join("\n"),
    );
    await migrate(cwd);
    expect(read(cwd, "src/db/schema.ts")).toContain('primaryKey: ["shopId", "code"]');
  });

  test("a text column is LONGTEXT, holding text past TEXT's 64 KB, read as a string (#679)", async () => {
    const cwd = project();

    await generate(cwd, ["model", "Post", "body:text!", "summary:text=it's"], {
      timestamps: false,
    });

    expect(read(cwd, "migrations/20261108090503_create_posts.sql")).toContain(
      "  `body` LONGTEXT NOT NULL,\n  `summary` LONGTEXT DEFAULT ('it''s')\n",
    );
    await migrate(cwd);
    const body = "b".repeat(70_000);
    await database.pool.query("INSERT INTO posts (id, body) VALUES ('1', ?)", [body]);
    const [rows] = await database.pool.query("SELECT body, summary FROM posts");
    expect(rows).toEqual([{ body, summary: "it's" }]);
    const schema = read(cwd, "src/db/schema.ts");
    expect(schema).toContain('body: { type: "string", null: false },');
    expect(schema).toContain(`summary: { type: "string", default: () => "it's" },`);
  });

  test("a text default past ASCII is read on MariaDB, and stays with MySQL, whose catalog garbles it (#679)", async () => {
    const cwd = project();
    await generate(cwd, ["model", "Post", "body:text", "place:text=café"], { timestamps: false });

    await migrate(cwd);

    expect(read(cwd, "src/db/schema.ts")).toContain(
      integrationServer() === "MARIADB_URL"
        ? 'place: { type: "string", default: () => "café" },'
        : 'place: "string",',
    );
    await database.pool.query("INSERT INTO posts (id) VALUES ('1')");
    const [rows] = await database.pool.query("SELECT place FROM posts");
    expect(rows).toEqual([{ place: "café" }]);
  });

  test("g migration adds a text column with a default, which the rows a table has take (#679)", async () => {
    const cwd = project();
    await generate(cwd, ["model", "Person"], { timestamps: false });
    await migrate(cwd);
    await database.pool.query("INSERT INTO people (id) VALUES ('1')");
    vi.setSystemTime(new Date("2026-11-08T09:05:04Z"));

    await generate(cwd, ["migration", "AddBioToPeople", "bio:text!=none"]);
    await migrate(cwd);

    const [rows] = await database.pool.query("SELECT bio FROM people");
    expect(rows).toEqual([{ bio: "none" }]);
    expect(read(cwd, "src/db/schema.ts")).toContain(
      'bio: { type: "string", null: false, default: () => "none" },',
    );
  });

  test("a default's backslashes are kept as written, not read as escapes (#679)", async () => {
    const cwd = project();
    await generate(cwd, ["model", "Path", "dir:string=C:\\", "note:text=a\\nb"], {
      timestamps: false,
    });

    await migrate(cwd);

    await database.pool.query("INSERT INTO paths (id) VALUES ('1')");
    const [rows] = await database.pool.query("SELECT dir, note FROM paths");
    expect(rows).toEqual([{ dir: "C:\\", note: "a\\nb" }]);
    const schema = read(cwd, "src/db/schema.ts");
    expect(schema).toContain(String.raw`dir: { type: "string", default: () => "C:\\" },`);
    expect(schema).toContain(String.raw`note: { type: "string", default: () => "a\\nb" },`);
  });

  test("--id integer gives the table a key MySQL makes", async () => {
    const cwd = project();

    await generate(cwd, ["model", "Order", "total:integer"], { integerId: true });

    expect(read(cwd, "migrations/20261108090503_create_orders.sql")).toContain(
      "  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,\n",
    );
    await migrate(cwd);
    expect(read(cwd, "src/db/schema.ts")).toContain('id: { type: "integer", null: false },');
  });

  test("a reference takes its table's key type, with a foreign key the database keeps", async () => {
    const cwd = project();
    await generate(cwd, ["model", "Order", "total:integer"], { integerId: true });
    await generate(cwd, ["model", "Customer"]);
    await migrate(cwd);

    await generate(cwd, ["model", "LineItem", "order:references", "customer:references"]);

    const written = read(cwd, "migrations/20261108090505_create_line_items.sql");
    expect(written).toContain(
      "  `order_id` BIGINT NOT NULL,\n  `customer_id` CHAR(36) NOT NULL,\n",
    );
    expect(written).toContain(
      "  CONSTRAINT `fk_line_items_order_id` FOREIGN KEY (`order_id`) REFERENCES `orders` (`id`),\n",
    );
    await migrate(cwd);
    const [keys] = await database.pool.query(
      `SELECT COLUMN_NAME AS name FROM information_schema.KEY_COLUMN_USAGE
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'line_items'
         AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY COLUMN_NAME`,
    );
    expect(keys).toEqual([{ name: "customer_id" }, { name: "order_id" }]);
  });

  test.each([
    ["its column's", "(`id` VARCHAR(64) COLLATE utf8mb4_bin PRIMARY KEY) DEFAULT CHARSET=utf8mb4"],
    ["its table's", "(`id` VARCHAR(64) PRIMARY KEY) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin"],
  ])(
    "a reference to a key with a collation of %s own carries it, so the database takes its foreign key",
    async (_, users) => {
      const cwd = project();
      mkdirSync(join(cwd, "migrations"), { recursive: true });
      writeFileSync(
        join(cwd, "migrations/20261108090000_create_users.sql"),
        `CREATE TABLE \`users\` ${users};\n`,
      );
      await migrate(cwd);

      await generate(cwd, ["model", "Post", "user:references"], { timestamps: false });
      expect(read(cwd, "migrations/20261108090503_create_posts.sql")).toContain(
        "  `user_id` VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,\n",
      );
      writeFileSync(
        join(cwd, "src/models/user.ts"),
        'import { ApplicationRecord } from "./application-record";\n\nexport class User extends ApplicationRecord {}\n',
      );
      await migrate(cwd);

      const insert = (table: string, values: string[]) =>
        database.pool.query(
          `INSERT INTO ${table} VALUES (${values.map(() => "?").join(", ")})`,
          values,
        );
      await insert("users", ["Jane"]);
      await insert("posts", ["00000000-0000-4000-8000-000000000001", "Jane"]);
      // Compared as the key compares, a reference to another case isn't the same user.
      await expect(
        insert("posts", ["00000000-0000-4000-8000-000000000002", "jane"]),
      ).rejects.toThrow(/foreign key/);
    },
  );

  test("g migration adds and removes a reference, its foreign key with it", async () => {
    const cwd = project();
    await generate(cwd, ["model", "Customer"]);
    await generate(cwd, ["model", "Invoice"]);
    await migrate(cwd);

    await generate(cwd, ["migration", "AddCustomerToInvoices", "customer:references"]);
    await migrate(cwd);
    await generate(cwd, ["migration", "RemoveCustomerFromInvoices", "customer:references"]);

    expect(read(cwd, "migrations/20261108090506_remove_customer_from_invoices.sql")).toMatch(
      /^ALTER TABLE `invoices` DROP FOREIGN KEY `fk_invoices_customer_id`;\n/,
    );
    await migrate(cwd);
    expect(read(cwd, "src/db/schema.ts")).not.toContain("customerId");
  });

  test("adds a NOT NULL column without a default, which MySQL fills with an empty value", async () => {
    const cwd = project();
    await generate(cwd, ["model", "Product"]);

    const { code } = await generate(cwd, ["migration", "AddSkuToProducts", "sku:string!"]);

    expect(code).toBe(0);
    expect(read(cwd, "migrations/20261108090504_add_sku_to_products.sql")).toBe(
      "ALTER TABLE `products` ADD COLUMN `sku` VARCHAR(255) NOT NULL;\n",
    );
  });

  test("a foreign key's name past MySQL's 64 characters is a digest, the same when it's dropped", async () => {
    const cwd = project();
    const long = "a_rather_long_table_name_for_a_reference";
    await generate(cwd, ["model", "Customer"]);
    await generate(cwd, ["migration", `Create${long}`, "customer_with_a_long_name:references"]);
    await migrate(cwd);

    await generate(cwd, [
      "migration",
      `RemoveCustomerWithALongNameFrom${long}`,
      "customer_with_a_long_name:references",
    ]);
    await migrate(cwd);

    expect(read(cwd, "src/db/schema.ts")).not.toContain("customerWithALongNameId");
  });
});

/** A column as the migration code takes it, with what `arbor g`'s syntax would give it. */
function column(name: string, more: Partial<ColumnArg> = {}): ColumnArg {
  return { name, type: "string", notNull: false, index: "none", ...more };
}

/** A nullable reference to `<name>s`, with what deleting its row does. */
function reference(name: string, onDelete: ColumnArg["onDelete"]): ColumnArg {
  const references = `${name}s`;
  return column(`${name}_id`, { type: "references", references, association: name, onDelete });
}

// Indexes on several columns and a reference's ON DELETE, which `arbor g`'s syntax doesn't give, on MySQL and MariaDB (#746).
describe("the migration code, past arbor g's syntax, on /mysql", () => {
  const none = new Map<string, string>();
  let database: MysqlDatabase;
  beforeEach(async () => {
    database = await openMysqlDatabase([]);
  });
  afterEach(() => database.dispose());

  /** Runs the SQL /mysql's plugin writes for each change, a statement at a time. */
  async function applied(...changes: Parameters<typeof cli.migration>[0][]) {
    for (const change of changes) {
      const result = cli.migration(change);
      if (!result.ok) throw new Error(result.error);
      for (const statement of result.sql.split(";\n").filter((each) => each.trim() !== "")) {
        await database.pool.query(statement);
      }
    }
    return database.pool;
  }

  test("a compound unique index, named as the generators name indexes, refuses a repeated pair", async () => {
    const pool = await applied({
      name: "CreateMemberships",
      columns: [column("team"), column("person")],
      indexes: [{ columns: ["team", "person"], unique: true }],
      keys: none,
      options: { timestamps: false },
    });
    const insert = (team: string, person: string) =>
      pool.query("INSERT INTO memberships (id, team, person) VALUES (UUID(), ?, ?)", [
        team,
        person,
      ]);
    await insert("a", "jane");
    await insert("a", "sam");
    await insert("b", "jane");
    await expect(insert("a", "jane")).rejects.toThrow(/index_memberships_on_team_and_person/);
  });

  test("an Add…To… migration writes a compound index on the columns it adds", async () => {
    const pool = await applied(
      { name: "CreatePeople", columns: [], keys: none, options: { timestamps: false } },
      {
        name: "AddTeamToPeople",
        columns: [column("team"), column("role")],
        indexes: [{ columns: ["team", "role"], unique: false }],
        keys: none,
        options: {},
      },
    );
    const [rows] = await pool.query(
      `SELECT DISTINCT INDEX_NAME AS name FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'people' AND INDEX_NAME <> 'PRIMARY'`,
    );
    expect(rows).toEqual([{ name: "index_people_on_team_and_role" }]);
  });
  /** A team and a member of it, whose reference does `onDelete` when the team is deleted. */
  async function teamWithMember(onDelete: ColumnArg["onDelete"]) {
    const pool = await applied(
      { name: "CreateTeams", columns: [], keys: none, options: { timestamps: false } },
      {
        name: "CreateMembers",
        columns: [reference("team", onDelete)],
        keys: new Map([["teams", "CHAR(36)"]]),
        options: { timestamps: false },
      },
    );
    await pool.query("INSERT INTO teams (id) VALUES ('a')");
    await pool.query("INSERT INTO members (id, team_id) VALUES ('m', 'a')");
    return pool;
  }

  test.each([
    { onDelete: "cascade", does: "removes the row", left: [] },
    { onDelete: "set null", does: "clears the reference", left: [{ id: "m", team_id: null }] },
  ] as const)("a reference's ON DELETE $onDelete $does", async ({ onDelete, left }) => {
    const pool = await teamWithMember(onDelete);
    await pool.query("DELETE FROM teams WHERE id = 'a'");
    expect((await pool.query("SELECT id, team_id FROM members"))[0]).toEqual(left);
  });

  test.each(["restrict", "no action"] as const)(
    "a reference's ON DELETE %s refuses to delete the row it points at",
    async (onDelete) => {
      const pool = await teamWithMember(onDelete);
      await expect(pool.query("DELETE FROM teams WHERE id = 'a'")).rejects.toThrow(/foreign key/);
    },
  );

  test("a text key tells apart IDs differing only in case", async () => {
    const pool = await applied({
      name: "CreateTokens",
      columns: [],
      keys: none,
      options: { textId: true, timestamps: false },
    });
    const long = "a".repeat(43);
    await pool.query("INSERT INTO tokens (id) VALUES (?), (?), (?)", [long, "Ab", "ab"]);
    const [rows] = await pool.query("SELECT id FROM tokens WHERE id = ? OR id = ?", ["ab", long]);
    expect(rows).toEqual(expect.arrayContaining([{ id: "ab" }, { id: long }]));
    expect(rows).toHaveLength(2);
  });

  test("a reference to a text key the same run makes takes the key's type, so its foreign key holds", async () => {
    const pool = await applied(
      {
        name: "CreateUsers",
        columns: [],
        keys: none,
        options: { textId: true, timestamps: false },
      },
      {
        name: "CreateSessions",
        columns: [{ ...reference("user", "cascade"), referencedKey: "text" }],
        keys: none,
        options: { textId: true, timestamps: false },
      },
    );
    await pool.query("INSERT INTO users (id) VALUES ('Ab')");
    await pool.query("INSERT INTO sessions (id, user_id) VALUES ('s', 'Ab')");
    await expect(
      pool.query("INSERT INTO sessions (id, user_id) VALUES ('t', 'ab')"),
    ).rejects.toThrow(/foreign key/i);
  });

  test("a reference to an integer key the same run makes takes the key's type", async () => {
    const pool = await applied(
      {
        name: "CreateOrders",
        columns: [],
        keys: none,
        options: { integerId: true, timestamps: false },
      },
      {
        name: "CreateLines",
        columns: [{ ...reference("order", "cascade"), referencedKey: "integer" }],
        keys: none,
        options: { integerId: true, timestamps: false },
      },
    );
    await pool.query("INSERT INTO orders (id) VALUES (7)");
    await pool.query("INSERT INTO `lines` (order_id) VALUES (7)");
    const [rows] = await pool.query("SELECT order_id FROM `lines`");
    expect(rows).toEqual([{ order_id: 7 }]);
  });

  test("a case-sensitive string column's unique index takes values differing only in case", async () => {
    const pool = await applied({
      name: "CreateCodes",
      columns: [column("code", { index: "unique", caseSensitive: true })],
      keys: none,
      options: { textId: true, timestamps: false },
    });
    await pool.query("INSERT INTO codes (id, code) VALUES ('1', 'Jane'), ('2', 'jane')");
    const [rows] = await pool.query("SELECT code FROM codes WHERE code = 'jane'");
    expect(rows).toEqual([{ code: "jane" }]);
  });

  test("an unlimited string column holds text past 255 characters, and past TEXT's 64 KB", async () => {
    const pool = await applied({
      name: "CreateTokens",
      columns: [column("value", { unlimited: true, caseSensitive: true })],
      keys: none,
      options: { textId: true, timestamps: false },
    });
    const value = "t".repeat(70_000);
    await pool.query("INSERT INTO tokens (id, value) VALUES ('1', ?)", [value]);
    const [rows] = await pool.query("SELECT value FROM tokens");
    expect(rows).toEqual([{ value }]);
  });

  test("an unlimited string column added with a default gives it to the rows a table has", async () => {
    const pool = await applied({
      name: "CreatePeople",
      columns: [],
      keys: none,
      options: { textId: true, timestamps: false },
    });
    await pool.query("INSERT INTO people (id) VALUES ('1')");
    await applied({
      name: "AddPlanToPeople",
      columns: [column("plan", { unlimited: true, notNull: true, default: "free" })],
      keys: none,
      options: { timestamps: false },
    });
    const [rows] = await pool.query("SELECT plan FROM people");
    expect(rows).toEqual([{ plan: "free" }]);
  });
});
