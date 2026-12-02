import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { runGenerate } from "../../../packages/arbor/cli/generate/command.ts";
import { runSchema } from "../../../packages/arbor/cli/schema/command.ts";
import { migratePgProject, pgSchemas, writePgProject } from "../../support/pg-project.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();
const schemas = pgSchemas();

/** A Postgres project on a schema of its own, with these files. */
async function project(files: Record<string, string> = {}): Promise<string> {
  const { url } = await schemas();
  return writePgProject(scratch("pg-generate-", true), { HYPERDRIVE: { url } }, files);
}

// Migrations are named for the UTC second they're written in, so the clock is set.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-08T09:05:03Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

/** Runs a generator (`g model …` or `g migration …`), collecting what it prints. */
async function generate(cwd: string, args: string[], options: { integerId?: boolean } = {}) {
  const [kind, name, ...columns] = args as ["model" | "migration", string, ...string[]];
  const output: string[] = [];
  const code = await runGenerate({ cwd, kind, name, columns, ...options }, (line) =>
    output.push(line),
  );
  return { code, output: output.join("\n") };
}

const read = (cwd: string, path: string) => readFileSync(join(cwd, path), "utf8");

// `g model` and `g migration` on a Postgres project (#285).
describe("the generators, on Postgres", () => {
  test("g model writes Postgres's migration and its Model, which arbor migrate applies", async () => {
    const cwd = await project();

    const { code, output } = await generate(cwd, ["model", "Product", "name:string!"]);

    expect([code, output]).toEqual([
      0,
      [
        "Wrote migrations/20261108090503_create_products.sql",
        "Wrote src/models/product.ts",
        "Wrote src/models/application-record.ts",
        "Next: npx arbor migrate, which applies it and writes src/db/schema.ts",
      ].join("\n"),
    ]);
    expect(read(cwd, "migrations/20261108090503_create_products.sql")).toMatch(
      /^CREATE TABLE products \(\n {2}id UUID PRIMARY KEY,\n {2}name TEXT NOT NULL,/,
    );
    await migratePgProject(cwd);
    expect(await runSchema({ cwd }, () => {})).toBe(0);
    expect(read(cwd, "src/db/schema.ts")).toContain(
      'id: { type: "uuid", null: false, generateId: true },',
    );
  });

  test("a reference takes its table's key type, as the migrated database declares it", async () => {
    const cwd = await project();
    await generate(cwd, ["model", "Order", "total:integer"], { integerId: true });
    await generate(cwd, ["model", "Customer"]);
    await migratePgProject(cwd);

    const { code, output } = await generate(cwd, [
      "model",
      "LineItem",
      "order:references",
      "customer:references",
    ]);

    expect([code, output.split("\n")[0]]).toEqual([
      0,
      "Wrote migrations/20261108090505_create_line_items.sql",
    ]);
    expect(read(cwd, "migrations/20261108090505_create_line_items.sql")).toContain(
      "  order_id BIGINT NOT NULL REFERENCES orders (id),\n  customer_id UUID NOT NULL REFERENCES customers (id),\n",
    );
  });

  test("a reference to a UUID key is a uuid attribute once migrated", async () => {
    const cwd = await project();
    await generate(cwd, ["model", "Customer"]);
    await migratePgProject(cwd);

    await generate(cwd, ["model", "Invoice", "customer:references"]);
    await migratePgProject(cwd);
    expect(await runSchema({ cwd }, () => {})).toBe(0);

    expect(read(cwd, "src/db/schema.ts")).toContain('customerId: { type: "uuid", null: false },');
  });
});
