// `--primary-key` (#650): a generated table whose key is several of its columns, applied to a local D1 and used through the Model that's generated with it.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { runGenerate, type GenerateOptions } from "../../../packages/arbor/cli/generate/command.ts";
import { runSchema } from "../../../packages/arbor/cli/schema/command.ts";
import { withD1Config } from "../../support/d1-config.ts";
import { migrateLocalD1 } from "../../support/local-d1.ts";

const scratch = new URL("../../.scratch/", import.meta.url).pathname;
const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A throwaway project with a Wrangler config. */
function project(): string {
  mkdirSync(scratch, { recursive: true });
  const cwd = mkdtempSync(join(scratch, "generate-key-"));
  made.push(cwd);
  const files = withD1Config({
    "tsconfig.json": '{ "extends": "../../tsconfig.json", "include": ["."] }',
    "wrangler.jsonc": '{ "d1_databases": [{ "binding": "DB", "database_name": "shop-db" }] }',
  });
  for (const [path, content] of Object.entries(files)) writeFileSync(join(cwd, path), content);
  return cwd;
}

/** Runs a generator, collecting what it prints. */
async function generate(cwd: string, args: string[], options: Partial<GenerateOptions> = {}) {
  const [kind, name, ...columns] = args as ["model" | "migration", string, ...string[]];
  const output: string[] = [];
  const code = await runGenerate({ cwd, kind, name, columns, ...options }, (line) =>
    output.push(line),
  );
  return { code, output: output.join("\n") };
}

/** The project's only migration's SQL. */
function onlyMigration(cwd: string): string {
  const [name] = readdirSync(join(cwd, "migrations"));
  return readFileSync(join(cwd, "migrations", name!), "utf8");
}

describe("--primary-key", () => {
  test("makes the columns it names the table's key, each NOT NULL, in its order", async () => {
    const cwd = project();

    const { code } = await generate(
      cwd,
      ["model", "Order", "total:integer", "number:integer", "shop_code:string"],
      { primaryKey: "shop_code,number", timestamps: false },
    );

    expect(code).toBe(0);
    expect(onlyMigration(cwd)).toBe(`CREATE TABLE orders (
  total INTEGER,
  number INTEGER NOT NULL,
  shop_code TEXT NOT NULL,
  PRIMARY KEY (shop_code, number)
);
`);
  });

  test("leaves out the index its first column's reference would have, which the key's serves", async () => {
    const cwd = project();

    await generate(cwd, ["model", "Tagging", "article:references", "tag:references"], {
      primaryKey: "article_id,tag_id",
    });

    expect(onlyMigration(cwd)).toBe(`CREATE TABLE taggings (
  article_id TEXT NOT NULL REFERENCES articles (id),
  tag_id TEXT NOT NULL REFERENCES tags (id),
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  PRIMARY KEY (article_id, tag_id)
);
CREATE INDEX index_taggings_on_tag_id ON taggings (tag_id);
`);
  });

  test("reads attribute names as their columns", async () => {
    const cwd = project();

    const { code } = await generate(
      cwd,
      ["model", "Tagging", "article:references", "tag:references"],
      { primaryKey: "articleId, tagId" },
    );

    expect(code).toBe(0);
    expect(onlyMigration(cwd)).toContain("PRIMARY KEY (article_id, tag_id)");
  });

  test("is what arbor schema then reads as the table's key", async () => {
    const cwd = project();
    await generate(cwd, ["model", "Order", "shop_id:integer", "id:integer"], {
      primaryKey: "shop_id,id",
      timestamps: false,
    });
    await migrateLocalD1(cwd);
    const output: string[] = [];

    const code = await runSchema({ cwd }, (line) => output.push(line));

    expect([code, output.filter((line) => line.startsWith("Note"))]).toEqual([0, []]);
    const schema = readFileSync(join(cwd, "src/db/schema.ts"), "utf8");
    expect(schema).toContain('orders: { attributes: orders, primaryKey: ["shopId", "id"] }');
  });

  test.each([
    {
      given: "a column the table doesn't have",
      primaryKey: "shop_id,idd",
      error: "--primary-key: orders has no column idd; name columns this command gives it",
    },
    {
      given: "one column",
      primaryKey: "shop_id",
      error: "--primary-key names two columns or more, as shop_id,id",
    },
    {
      given: "a column twice",
      primaryKey: "shop_id,shop_id",
      error: "--primary-key names shop_id twice",
    },
    {
      given: "a column databases can't index",
      primaryKey: "shop_id,notes",
      error: "--primary-key: notes can't be in a key, as MySQL can't index its type; use string",
    },
  ])("refuses $given", async ({ primaryKey, error }) => {
    const cwd = project();

    const { code, output } = await generate(
      cwd,
      ["model", "Order", "shop_id:integer", "id:integer", "notes:text"],
      { primaryKey },
    );

    expect([code, output]).toEqual([1, `${error}\nWrote nothing`]);
  });

  test("refuses a migration that doesn't create a table", async () => {
    const { code, output } = await generate(
      project(),
      ["migration", "AddShopToOrders", "shop_id:integer", "id:integer"],
      { primaryKey: "shop_id,id" },
    );

    expect([code, output]).toEqual([
      1,
      "AddShopToOrders: --primary-key only goes with a new table\nWrote nothing",
    ]);
  });

  test("refuses --id beside it", async () => {
    const { code, output } = await generate(
      project(),
      ["model", "Order", "shop_id:integer", "id:integer"],
      { primaryKey: "shop_id,id", integerId: true },
    );

    expect([code, output]).toEqual([1, "Give --primary-key or --id, not both\nWrote nothing"]);
  });
});

test("a reference to a table with a composite key is refused, as one column can't reference it", async () => {
  const cwd = project();
  await generate(cwd, ["model", "Order", "shop_id:integer", "id:integer"], {
    primaryKey: "shop_id,id",
  });
  await migrateLocalD1(cwd);

  const { code, output } = await generate(cwd, ["model", "Item", "order:references"]);

  expect([code, output]).toEqual([
    1,
    "order:references: the primary key of orders is several columns (shop_id, id), which one column can't reference; give Item each as a column of its own\nWrote nothing",
  ]);
});
