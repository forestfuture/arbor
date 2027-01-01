import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Miniflare } from "miniflare";
import { startMiniflare } from "../../support/miniflare.ts";
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { runGenerate } from "../../../packages/arbor/cli/generate/command.ts";
import { runSchema } from "../../../packages/arbor/cli/schema/command.ts";
import { connect } from "../../../packages/arbor/src/adapters/d1/index.ts";
import { column as attributeColumn, sql } from "../../../packages/arbor/src/index.ts";
import { cli } from "../../../packages/arbor/cli/adapters/d1/plugin.ts";
import type { ColumnArg } from "../../../packages/arbor/cli/generate/columns.ts";
import { d1Config, withD1Config } from "../../support/d1-config.ts";
import { migrateLocalD1 } from "../../support/local-d1.ts";

// Inside tests/ (gitignored), so a generated project's imports of the library resolve as they
// do in the repo, through tsconfig.json's paths.
const scratch = new URL("../../.scratch/", import.meta.url).pathname;
const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/**
 * A throwaway project with a Wrangler config: its files, by path. Its tsconfig.json takes the tests'
 * `paths`, so its Models import `@forestfuture/arbor` by name: tests/tsconfig.json doesn't cover it,
 * since a wildcard skips dot-folders.
 */
function project(files: Record<string, string> = {}): string {
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, "generate-"));
  made.push(dir);
  const all = {
    "tsconfig.json": '{ "extends": "../../tsconfig.json", "include": ["."] }',
    "wrangler.jsonc": '{ "d1_databases": [{ "binding": "DB", "database_name": "shop-db" }] }',
    ...files,
  };
  for (const [path, content] of Object.entries(withD1Config(all))) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

/** Runs a generator (`g model …` or `g migration …`), collecting what it prints. */
async function generate(
  cwd: string,
  args: string[],
  options: Partial<Parameters<typeof runGenerate>[0]> = {},
) {
  const [kind, name, ...columns] = args as ["model" | "migration", string, ...string[]];
  const output: string[] = [];
  const code = await runGenerate({ cwd, kind, name, columns, ...options }, (line) =>
    output.push(line),
  );
  return { code, output: output.join("\n") };
}

/** Migrates the project's local D1, as `arbor migrate` would, and writes its schema. */
async function migrated(cwd: string): Promise<void> {
  await migrateLocalD1(cwd);
  const output: string[] = [];
  if ((await runSchema({ cwd }, (line) => output.push(line))) !== 0) {
    throw new Error(output.join("\n"));
  }
}

/** A generated Model file's classes, loaded as an app would import them (typed loosely). */
async function modelsIn(cwd: string, path: string) {
  const models: Record<string, any> = await import(join(cwd, path));
  return models;
}

// Migrations are named for the UTC second they're written in, so the clock is set.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-08T09:05:03Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

const read = (cwd: string, path: string) => readFileSync(join(cwd, path), "utf8");

describe("arbor g model", () => {
  test("writes a migration and a Model, and says arbor migrate writes the schema", async () => {
    const cwd = project();

    const { code, output } = await generate(cwd, [
      "model",
      "Product",
      "name:string!",
      "priceCents:integer!=0",
    ]);

    expect(code).toBe(0);
    expect(output).toBe(`Wrote migrations/20261108090503_create_products.sql
Wrote src/models/product.ts
Wrote src/models/application-record.ts
Next: npx arbor migrate, which applies it and writes src/db/schema.ts`);
    expect(read(cwd, "src/models/product.ts"))
      .toBe(`import { ApplicationRecord } from "./application-record";

export class Product extends ApplicationRecord {}
`);
    expect(existsSync(join(cwd, "src/db/schema.ts"))).toBe(false);
    await migrated(cwd);
    expect(read(cwd, "src/db/schema.ts")).toContain(
      '  priceCents: { type: "integer", null: false, default: () => 0 },',
    );
  });

  test("the generated application-record.ts shows how to hide attributes from toJSON", async () => {
    const cwd = project();
    await generate(cwd, ["model", "User", "email:string!"]);

    expect(read(cwd, "src/models/application-record.ts")).toContain(
      '// static override hiddenAttributes = ["passwordDigest"];',
    );
  });

  test("a reference takes its table's key type from the local database, and its belongsTo imports the target's file", async () => {
    const cwd = project();
    await generate(cwd, ["model", "Order", "total:integer"], { integerId: true });
    await migrateLocalD1(cwd);

    const { code } = await generate(cwd, [
      "model",
      "LineItem",
      "order:references",
      "quantity:integer!=1",
    ]);

    expect(code).toBe(0);
    expect(read(cwd, "migrations/20261108090504_create_line_items.sql")).toContain(
      "order_id INTEGER NOT NULL REFERENCES orders (id)",
    );
    expect(read(cwd, "src/models/line-item.ts"))
      .toBe(`import { belongsTo } from "@forestfuture/arbor";
import { ApplicationRecord } from "./application-record";
import { Order } from "./order";

export class LineItem extends ApplicationRecord {
  order = belongsTo(Order);
}
`);
  });

  test("--models puts Models and ApplicationRecord in another folder", async () => {
    const cwd = project();

    const model = await generate(cwd, ["model", "Product"], { models: "src/app/models" });

    expect(model.output).toBe(`Wrote migrations/20261108090503_create_products.sql
Wrote src/app/models/product.ts
Wrote src/app/models/application-record.ts
Next: npx arbor migrate --models src/app/models, which applies it and writes src/db/schema.ts`);
    expect(read(cwd, "src/app/models/product.ts")).toContain(
      'import { ApplicationRecord } from "./application-record";',
    );
    expect(read(cwd, "src/app/models/application-record.ts")).toContain(
      'import { schema } from "../../db/schema";',
    );
    expect(existsSync(join(cwd, "src/models"))).toBe(false);
  });

  test("refuses before writing anything when the schema can't be written (a Drizzle schema folder)", async () => {
    const cwd = project({ "src/db/schema/index.ts": "export {};" });

    const { code, output } = await generate(cwd, ["model", "Product"]);

    expect(code).toBe(1);
    expect(output).toMatch(
      /^src\/db\/schema\.ts would take over imports of the folder src\/db\/schema\/.*\nWrote nothing$/,
    );
    expect(existsSync(join(cwd, "migrations"))).toBe(false);
    expect(existsSync(join(cwd, "src/models"))).toBe(false);
  });

  test("--out names another schema file, as in a Drizzle project with its own src/db/schema/", async () => {
    const cwd = project({ "src/db/schema/index.ts": "export {};" });

    const { code, output } = await generate(cwd, ["model", "Product"], {
      out: "src/db/arbor.ts",
    });

    expect(code).toBe(0);
    expect(output).toContain(
      "Next: npx arbor migrate --out src/db/arbor.ts, which applies it and writes src/db/arbor.ts",
    );
    expect(read(cwd, "src/models/application-record.ts")).toContain('from "../db/arbor";');
  });

  test("quotes a path with a space in the next step, so it can be pasted", async () => {
    const cwd = project();

    const { output } = await generate(cwd, ["model", "Product"], { out: "src/my db/schema.ts" });

    expect(output).toContain(`Next: npx arbor migrate --out 'src/my db/schema.ts', which`);
  });

  test("--models appends to one file", async () => {
    const cwd = project();
    await generate(cwd, ["model", "User", "email:string!:unique"], { models: "src/models.ts" });
    await migrateLocalD1(cwd);

    await generate(cwd, ["model", "Post", "user:references"], { models: "src/models.ts" });

    expect(read(cwd, "src/models.ts")).toBe(`import { belongsTo } from "@forestfuture/arbor";
import { ApplicationRecord } from "./application-record";

export class User extends ApplicationRecord {}

export class Post extends ApplicationRecord {
  user = belongsTo(User);
}
`);
  });

  test("refuses, writing nothing, when the Model file already exists", async () => {
    const cwd = project();
    await generate(cwd, ["model", "Product"]);

    expect(await generate(cwd, ["model", "Product"])).toEqual({
      code: 1,
      output: "src/models/product.ts already exists\nWrote nothing",
    });
    expect(readdirSync(join(cwd, "migrations"))).toEqual(["20261108090503_create_products.sql"]);
  });
});

describe("names", () => {
  test("a plural Model name is made singular, with a note", async () => {
    const cwd = project();

    const { code, output } = await generate(cwd, ["model", "line_items"]);

    expect(code).toBe(0);
    expect(output).toContain("Wrote src/models/line-item.ts");
    expect(output).toContain("Note: line_items looks plural, so the Model is LineItem");
    expect(read(cwd, "src/models/line-item.ts")).toContain(
      "export class LineItem extends ApplicationRecord {}",
    );
  });

  test("a name that isn't letters, digits and _ is refused, and nothing is written", async () => {
    const cwd = project();

    expect(await generate(cwd, ["migration", "../../evil"])).toEqual({
      code: 1,
      output:
        "../../evil isn't a migration name; use letters, digits and _, like AddSkuToProducts\nWrote nothing",
    });
    expect(await generate(cwd, ["model", "foo-bar"])).toEqual({
      code: 1,
      output: "foo-bar isn't a Model name; use letters and digits, like LineItem\nWrote nothing",
    });
    expect(readdirSync(cwd)).toEqual(["arbor.jsonc", "tsconfig.json", "wrangler.jsonc"]);
  });
});

describe("arbor g migration", () => {
  test("adds and removes columns, named after the existing migrations", async () => {
    const cwd = project({
      "migrations/0007_create_products.sql": "CREATE TABLE products (id TEXT PRIMARY KEY);",
    });

    const added = await generate(cwd, [
      "migration",
      "AddSkuToProducts",
      "sku:string:unique",
      "active:boolean!=true",
    ]);
    const removed = await generate(cwd, ["migration", "RemoveSkuFromProducts", "sku"]);

    expect(added.code).toBe(0);
    expect(added.output).toMatch(/^Wrote migrations\/20261108090503_add_sku_to_products\.sql\n/);
    expect(removed.code).toBe(0);
    expect(read(cwd, "migrations/20261108090504_remove_sku_from_products.sql")).toContain(
      "ALTER TABLE products DROP COLUMN sku;",
    );
    await migrated(cwd);
    expect(read(cwd, "src/db/schema.ts")).toContain("export const products = {");
    expect(read(cwd, "src/db/schema.ts")).not.toContain("sku:");
  });

  test("first notes a D1 database arbor.jsonc doesn't name", async () => {
    const cwd = project({
      "wrangler.jsonc": JSON.stringify({ d1_databases: [{ binding: "DB" }, { binding: "LOGS" }] }),
      "arbor.jsonc": d1Config("DB"),
      "migrations/.keep": "",
    });

    const { code, output } = await generate(cwd, ["migration", "BackfillPrices"]);

    expect(code).toBe(0);
    expect(output.split("\n")[0]).toBe(
      "Note: wrangler.jsonc has the D1 database LOGS, which arbor.jsonc doesn't name; run `npx arbor init` to add it",
    );
  });

  test("an empty migration for any other name; a NOT NULL column without a default is refused", async () => {
    const cwd = project({
      "migrations/0001_create_products.sql": "CREATE TABLE products (id TEXT PRIMARY KEY);",
    });

    expect((await generate(cwd, ["migration", "BackfillPrices"])).code).toBe(0);
    expect(read(cwd, "migrations/20261108090503_backfill_prices.sql")).toBe(
      "-- Write the migration's SQL here.\n",
    );
    expect(await generate(cwd, ["migration", "AddSkuToProducts", "sku:string!"])).toEqual({
      code: 1,
      output:
        "products.sku: SQLite can't add a NOT NULL column without a default; give one (sku:string!=…) or leave out the !\nWrote nothing",
    });
  });

  /** A project with two D1 databases: DB, reading `migrations/`, then LOGS, reading `logs/`. */
  const twoDatabases = () =>
    project({
      "wrangler.jsonc":
        '{ "d1_databases": [{ "binding": "DB" }, { "binding": "LOGS", "migrations_dir": "logs" }] }',
    });

  test("with several databases, writes for the first unless --database names another", async () => {
    const cwd = twoDatabases();

    expect((await generate(cwd, ["model", "Product"])).output).toBe(
      "Wrote migrations/20261108090503_create_products.sql\nWrote src/models/product.ts\nWrote src/models/db-record.ts\nNext: npx arbor migrate, which applies it and writes src/db/DB.ts",
    );
    expect((await generate(cwd, ["model", "Entry"], { database: "LOGS" })).output).toBe(
      "Wrote logs/20261108090503_create_entries.sql\nWrote src/models/entry.ts\nWrote src/models/logs-record.ts\nNext: npx arbor migrate, which applies it and writes src/db/LOGS.ts",
    );
  });

  // `migrate` migrates every database, LOGS included (#313).
  test("with several databases, the next step is plain migrate", async () => {
    const { output } = await generate(twoDatabases(), ["model", "Entry"], { database: "LOGS" });

    expect(output.split("\n").at(-1)).toBe(
      "Next: npx arbor migrate, which applies it and writes src/db/LOGS.ts",
    );
  });

  test("a migrations_pattern the file wouldn't match is refused", async () => {
    const drizzle = project({
      "wrangler.jsonc":
        '{ "d1_databases": [{ "binding": "DB", "migrations_pattern": "migrations/*/migration.sql" }] }',
    });

    expect(await generate(drizzle, ["model", "Product"])).toEqual({
      code: 1,
      output:
        "migrations/20261108090503_create_products.sql wouldn't match migrations_pattern (migrations/*/migration.sql) in wrangler.jsonc, so it wouldn't be applied; write the migration with your migration tool instead",
    });
    expect(existsSync(join(drizzle, "migrations"))).toBe(false);
  });
});

// Each test starts Miniflare, which takes longer than the default 5 s on a loaded machine (#182).
describe("generated files against D1", { timeout: 30_000 }, () => {
  let mf: Miniflare | undefined;
  afterAll(() => mf?.dispose());

  test("the migrations apply to D1, and the Models create and find records through them", async () => {
    const cwd = project();
    await generate(cwd, ["model", "User", "email:string!:unique", "admin:boolean!=false"]);
    await generate(cwd, ["model", "Post", "user:references", "title:string!", "meta:json"]);
    await generate(cwd, ["migration", "AddViewsToPosts", "views:integer!=0:index"]);
    await migrated(cwd);
    mf = startMiniflare({ d1: { DB: "DB" } });
    const binding = await mf.getD1Database("DB");
    for (const file of readdirSync(join(cwd, "migrations")).sort()) {
      await binding.exec(read(cwd, `migrations/${file}`).replaceAll("\n", " "));
    }
    const { User } = await modelsIn(cwd, "src/models/user.ts");
    const { Post } = await modelsIn(cwd, "src/models/post.ts");
    const db = connect(binding);

    const user = await db.model(User).createOrThrow({ email: "jane@example.com" });
    const post = await db
      .model(Post)
      .createOrThrow({ userId: user.id, title: "Hello", meta: { tags: ["a"] } });
    const found = await db.model(Post).find(post.id);

    expect([user.admin, found.views, found.meta, (await found.user())?.email]).toEqual([
      false,
      0,
      { tags: ["a"] },
      "jane@example.com",
    ]);
  });

  // A database whose entry keeps datetimes as Unix times gets them in new tables too (#915).
  test("with datetimeStorage, datetimes and timestamps are INTEGER columns, read and written as Dates", async () => {
    const cwd = project({
      "arbor.jsonc": JSON.stringify({
        databases: { DB: { adapter: "d1", datetimeStorage: "unixMilliseconds" } },
      }),
    });
    await generate(cwd, ["model", "Event", "happenedAt:datetime!", "title:string"]);
    await generate(cwd, ["migration", "AddSeenAtToEvents", "seenAt:datetime"]);

    const migrations = readdirSync(join(cwd, "migrations")).sort();
    expect(read(cwd, `migrations/${migrations[0]}`)).toBe(`CREATE TABLE events (
  id TEXT PRIMARY KEY NOT NULL,
  happened_at INTEGER NOT NULL,
  title TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`);
    expect(read(cwd, `migrations/${migrations[1]}`)).toBe(
      "ALTER TABLE events ADD COLUMN seen_at INTEGER;\n",
    );
    await migrated(cwd);
    expect(read(cwd, "src/db/schema.ts")).toContain(
      '  happenedAt: { type: "datetime", null: false, storage: "unixMilliseconds" },',
    );
    expect(read(cwd, "src/db/schema.ts")).toContain('  datetimeStorage: "unixMilliseconds",\n');
    mf = startMiniflare({ d1: { DB: "DB" } });
    const binding = await mf.getD1Database("DB");
    for (const file of migrations) {
      await binding.exec(read(cwd, `migrations/${file}`).replaceAll("\n", " "));
    }
    const { Event } = await modelsIn(cwd, "src/models/event.ts");
    const happenedAt = new Date("2026-09-11T08:27:49.113Z");

    const event = await connect(binding).model(Event).createOrThrow({ happenedAt });
    const found = await connect(binding).model(Event).find(event.id);
    const row = await binding
      .prepare(
        "SELECT typeof(happened_at) AS stored, happened_at, typeof(created_at) AS made FROM events",
      )
      .first();

    const matched = await connect(binding)
      .model(Event)
      .where(sql`${attributeColumn("happenedAt")} = ${happenedAt}`)
      .count();

    expect(found.happenedAt).toEqual(happenedAt);
    expect(row).toEqual({ stored: "integer", happened_at: 1789115269113, made: "integer" });
    expect(matched).toBe(1);
  });

  // The setting belongs to one database's entry, so another database keeps ISO text (#915).
  test("with several databases, each keeps its datetimes as its own entry says", async () => {
    const cwd = project({
      "wrangler.jsonc":
        '{ "d1_databases": [{ "binding": "DB" }, { "binding": "LOGS", "migrations_dir": "logs" }] }',
      "arbor.jsonc": JSON.stringify({
        databases: {
          DB: { adapter: "d1", datetimeStorage: "unixMilliseconds" },
          LOGS: { adapter: "d1" },
        },
      }),
    });
    await generate(cwd, ["model", "Event", "happenedAt:datetime"]);
    await generate(cwd, ["model", "Entry", "loggedAt:datetime"], { database: "LOGS" });

    const [eventsMigration] = readdirSync(join(cwd, "migrations"));
    const [entriesMigration] = readdirSync(join(cwd, "logs"));
    expect(read(cwd, `migrations/${eventsMigration}`)).toContain("  happened_at INTEGER,\n");
    expect(read(cwd, `logs/${entriesMigration}`)).toContain("  logged_at DATETIME,\n");
    await migrated(cwd);
    expect(read(cwd, "src/db/DB.ts")).toContain('  datetimeStorage: "unixMilliseconds",\n');
    expect(read(cwd, "src/db/LOGS.ts")).not.toContain("datetimeStorage");
    mf = startMiniflare({ d1: { DB: "DB", LOGS: "LOGS" } });
    const events = await mf.getD1Database("DB");
    const logs = await mf.getD1Database("LOGS");
    await events.exec(read(cwd, `migrations/${eventsMigration}`).replaceAll("\n", " "));
    await logs.exec(read(cwd, `logs/${entriesMigration}`).replaceAll("\n", " "));
    const { Event } = await modelsIn(cwd, "src/models/event.ts");
    const { Entry } = await modelsIn(cwd, "src/models/entry.ts");
    const at = new Date("2026-09-11T08:27:49.113Z");

    await connect(events).model(Event).createOrThrow({ happenedAt: at });
    // oxlint-disable-next-line arbor/one-model-per-test -- one behavior: the two databases, side by side, keep a Date apart
    await connect(logs).model(Entry).createOrThrow({ loggedAt: at });
    const eventsWhere = connect(events)
      .model(Event)
      .where(sql`${attributeColumn("happenedAt")} = ${at}`);
    const entriesWhere = connect(logs)
      .model(Entry)
      .where(sql`${attributeColumn("loggedAt")} = ${at}`);

    expect(await events.prepare("SELECT happened_at AS stored FROM events").first()).toEqual({
      stored: at.getTime(),
    });
    expect(await logs.prepare("SELECT logged_at AS stored FROM entries").first()).toEqual({
      stored: at.toISOString(),
    });
    expect([await eventsWhere.count(), await entriesWhere.count()]).toEqual([1, 1]);
  });

  test("with datetimeStorage, a datetime not named …_at is noted, since it would read as an integer", async () => {
    const cwd = project({
      "arbor.jsonc": JSON.stringify({
        databases: { DB: { adapter: "d1", datetimeStorage: "unixMilliseconds" } },
      }),
    });

    const { code, output } = await generate(cwd, [
      "model",
      "Event",
      "starts:datetime",
      "endsAt:datetime",
    ]);

    expect(code).toBe(0);
    expect(output).toContain(
      'Note: events.starts is INTEGER, which arbor schema reads as an integer, not a Date; name it starts_at, or override it in its Model as { type: "datetime", storage: "unixMilliseconds" }',
    );
    expect(output).not.toContain("events.ends_at");
  });

  // The setting is arbor.jsonc's, not Wrangler's d1_databases entry's (#915).
  test("with datetimeStorage, arbor schema reads a D1 INTEGER …_at column as that Unix time", async () => {
    const cwd = project({
      "arbor.jsonc": JSON.stringify({
        databases: { DB: { adapter: "d1", datetimeStorage: "unixSeconds" } },
      }),
      "migrations/0001_create_events.sql":
        "CREATE TABLE events (id INTEGER PRIMARY KEY, published_at INTEGER, views INTEGER);\n",
    });

    await migrated(cwd);

    const schema = read(cwd, "src/db/schema.ts");
    expect(schema).toContain('  publishedAt: { type: "datetime", storage: "unixSeconds" },');
    expect(schema).toContain('  views: "integer",');
  });

  test("a generated reference can be removed again, and the migrations still apply to D1", async () => {
    const cwd = project();
    await generate(cwd, ["model", "User"]);
    await migrateLocalD1(cwd);
    await generate(cwd, ["model", "Post", "user:references", "title"]);
    const removed = await generate(cwd, ["migration", "RemoveUserFromPosts", "user:references"]);
    const local = startMiniflare({ d1: { DB: "DB" } });
    const binding = await local.getD1Database("DB");

    try {
      for (const file of readdirSync(join(cwd, "migrations")).sort()) {
        await binding.exec(read(cwd, `migrations/${file}`).replaceAll("\n", " "));
      }
      expect(removed.code).toBe(0);
      await migrated(cwd);
      expect(read(cwd, "src/db/schema.ts")).not.toContain("userId");
    } finally {
      await local.dispose();
    }
  });
});

/** The SQL D1's plugin writes for a change `arbor g`'s syntax can't ask for, run on a fresh D1. */
async function appliedToD1(...changes: Parameters<typeof cli.migration>[0][]) {
  const local = startMiniflare({ d1: { DB: "DB" } });
  const binding = await local.getD1Database("DB");
  for (const change of changes) {
    const result = cli.migration(change);
    if (!result.ok) throw new Error(result.error);
    await binding.exec(result.sql.replaceAll("\n", " "));
  }
  return { binding, dispose: () => local.dispose() };
}

/** A column as the migration code takes it, with what `arbor g`'s syntax would give it. */
function column(name: string, more: Partial<ColumnArg> = {}): ColumnArg {
  return { name, type: "string", notNull: false, index: "none", ...more };
}

/** A nullable reference to `<name>s`, with what deleting its row does. */
function reference(name: string, onDelete: ColumnArg["onDelete"]): ColumnArg {
  const references = `${name}s`;
  return column(`${name}_id`, { type: "references", references, association: name, onDelete });
}

// Indexes on several columns and a reference's ON DELETE, which `arbor g`'s syntax doesn't give, on D1 (#746).
describe("the migration code, past arbor g's syntax, on D1", { timeout: 30_000 }, () => {
  const none = new Map<string, string>();

  test("a compound unique index, named as the generators name indexes, refuses a repeated pair", async () => {
    const { binding, dispose } = await appliedToD1({
      name: "CreateMemberships",
      columns: [column("team"), column("person")],
      indexes: [{ columns: ["team", "person"], unique: true }],
      keys: none,
      options: { timestamps: false },
    });
    try {
      const insert = (id: string, team: string, person: string) =>
        binding
          .prepare("INSERT INTO memberships (id, team, person) VALUES (?, ?, ?)")
          .bind(id, team, person)
          .run();
      await insert("1", "a", "jane");
      await insert("2", "a", "sam");
      await insert("3", "b", "jane");
      await expect(insert("4", "a", "jane")).rejects.toThrow(/UNIQUE/);
      const { results } = await binding
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'memberships' AND sql IS NOT NULL",
        )
        .all();
      expect(results).toEqual([{ name: "index_memberships_on_team_and_person" }]);
    } finally {
      await dispose();
    }
  });

  test("an Add…To… migration writes a compound index on the columns it adds", async () => {
    const { binding, dispose } = await appliedToD1(
      { name: "CreatePeople", columns: [], keys: none, options: { timestamps: false } },
      {
        name: "AddTeamToPeople",
        columns: [column("team"), column("role")],
        indexes: [{ columns: ["team", "role"], unique: false }],
        keys: none,
        options: {},
      },
    );
    try {
      const { results } = await binding
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'people' AND sql IS NOT NULL",
        )
        .all();
      expect(results).toEqual([{ name: "index_people_on_team_and_role" }]);
    } finally {
      await dispose();
    }
  });
  /** A team and a member of it, whose reference does `onDelete` when the team is deleted. */
  async function teamWithMember(onDelete: ColumnArg["onDelete"]) {
    const fresh = await appliedToD1(
      { name: "CreateTeams", columns: [], keys: none, options: { timestamps: false } },
      {
        name: "CreateMembers",
        columns: [reference("team", onDelete)],
        keys: new Map([["teams", "TEXT"]]),
        options: { timestamps: false },
      },
    );
    await fresh.binding.prepare("INSERT INTO teams (id) VALUES ('a')").run();
    await fresh.binding.prepare("INSERT INTO members (id, team_id) VALUES ('m', 'a')").run();
    return fresh;
  }

  test.each([
    { onDelete: "cascade", does: "removes the row", left: [] },
    { onDelete: "set null", does: "clears the reference", left: [{ id: "m", team_id: null }] },
  ] as const)("a reference's ON DELETE $onDelete $does", async ({ onDelete, left }) => {
    const { binding, dispose } = await teamWithMember(onDelete);
    try {
      await binding.prepare("DELETE FROM teams WHERE id = 'a'").run();
      const { results } = await binding.prepare("SELECT id, team_id FROM members").all();
      expect(results).toEqual(left);
    } finally {
      await dispose();
    }
  });

  test.each(["restrict", "no action"] as const)(
    "a reference's ON DELETE %s refuses to delete the row it points at",
    async (onDelete) => {
      const { binding, dispose } = await teamWithMember(onDelete);
      try {
        await expect(binding.prepare("DELETE FROM teams WHERE id = 'a'").run()).rejects.toThrow(
          /FOREIGN KEY/,
        );
      } finally {
        await dispose();
      }
    },
  );

  test("a Create… migration makes the table it names, which needn't be its name's plural", async () => {
    const { binding, dispose } = await appliedToD1({
      name: "CreateUserCustom",
      table: "user_custom",
      columns: [column("email")],
      keys: none,
      options: { timestamps: false },
    });
    try {
      await binding
        .prepare("INSERT INTO user_custom (id, email) VALUES ('1', 'jane@example.com')")
        .run();
      const { results } = await binding.prepare("SELECT email FROM user_custom").all();
      expect(results).toEqual([{ email: "jane@example.com" }]);
    } finally {
      await dispose();
    }
  });
});
