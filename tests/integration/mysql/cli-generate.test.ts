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
import { openMysqlDatabase, type MysqlDatabase } from "../../support/mysql.ts";
import { writeMysqlProject } from "../../support/mysql-project.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();

/** Runs a generator (`g model …` or `g migration …`), collecting what it prints. */
async function generate(
  cwd: string,
  args: string[],
  options: { integerId?: boolean; timestamps?: boolean } = {},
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

// What the Better Auth entry's migration needs from the migration code (#746), on MySQL and MariaDB.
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
  test("a reference's ON DELETE: cascade removes the row, set null clears it, restrict and no action refuse", async () => {
    const child = (table: string, onDelete: NonNullable<ColumnArg["onDelete"]>) => ({
      name: `Create${table}`,
      columns: [reference("team", onDelete)],
      keys: new Map([["teams", "CHAR(36)"]]),
      options: { timestamps: false },
    });
    const pool = await applied(
      { name: "CreateTeams", columns: [], keys: none, options: { timestamps: false } },
      child("Members", "cascade"),
      child("Notes", "set null"),
      child("Invites", "restrict"),
      child("Requests", "no action"),
    );
    const run = (sql: string, ...values: string[]) => pool.query(sql, values);
    await run("INSERT INTO teams (id) VALUES ('a'), ('b'), ('c')");
    await run("INSERT INTO members (id, team_id) VALUES ('m', 'a')");
    await run("INSERT INTO notes (id, team_id) VALUES ('n', 'a')");
    await run("INSERT INTO invites (id, team_id) VALUES ('i', 'b')");
    await run("INSERT INTO requests (id, team_id) VALUES ('r', 'c')");
    await run("DELETE FROM teams WHERE id = 'a'");
    await expect(run("DELETE FROM teams WHERE id = 'b'")).rejects.toThrow(/foreign key/);
    await expect(run("DELETE FROM teams WHERE id = 'c'")).rejects.toThrow(/foreign key/);
    const rows = async (table: string) => (await pool.query(`SELECT id, team_id FROM ${table}`))[0];
    expect([await rows("members"), await rows("notes")]).toEqual([
      [],
      [{ id: "n", team_id: null }],
    ]);
  });
});
