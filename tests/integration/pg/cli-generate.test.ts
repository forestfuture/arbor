import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { runGenerate } from "../../../packages/arbor/cli/generate/command.ts";
import { runSchema } from "../../../packages/arbor/cli/schema/command.ts";
import { cli } from "../../../packages/arbor/cli/adapters/postgresql/plugin.ts";
import type { ColumnArg } from "../../../packages/arbor/cli/generate/columns.ts";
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

/** A column as the migration code takes it, with what `arbor g`'s syntax would give it. */
function column(name: string, more: Partial<ColumnArg> = {}): ColumnArg {
  return { name, type: "string", notNull: false, index: "none", ...more };
}

/** A nullable reference to `<name>s`, with what deleting its row does. */
function reference(name: string, onDelete: ColumnArg["onDelete"]): ColumnArg {
  const references = `${name}s`;
  return column(`${name}_id`, { type: "references", references, association: name, onDelete });
}

// What the Better Auth entry's migration needs from the migration code (#746), on Postgres.
describe("the migration code, past arbor g's syntax, on Postgres", () => {
  const none = new Map<string, string>();

  /** Runs the SQL Postgres's plugin writes for each change on a schema of its own. */
  async function applied(...changes: Parameters<typeof cli.migration>[0][]) {
    const { pool } = await schemas();
    for (const change of changes) {
      const result = cli.migration(change);
      if (!result.ok) throw new Error(result.error);
      await pool.query({ text: result.sql });
    }
    return pool;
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
      pool.query({
        text: "INSERT INTO memberships (id, team, person) VALUES (gen_random_uuid(), $1, $2)",
        values: [team, person],
      });
    await insert("a", "jane");
    await insert("a", "sam");
    await insert("b", "jane");
    await expect(insert("a", "jane")).rejects.toThrow(/index_memberships_on_team_and_person/);
  });
  test("a reference's ON DELETE: cascade removes the row, set null clears it, restrict and no action refuse", async () => {
    const child = (table: string, onDelete: NonNullable<ColumnArg["onDelete"]>) => ({
      name: `Create${table}`,
      columns: [reference("team", onDelete)],
      keys: new Map([["teams", "UUID"]]),
      options: { timestamps: false },
    });
    const pool = await applied(
      { name: "CreateTeams", columns: [], keys: none, options: { timestamps: false } },
      child("Members", "cascade"),
      child("Notes", "set null"),
      child("Invites", "restrict"),
      child("Requests", "no action"),
    );
    const run = (text: string, ...values: string[]) => pool.query({ text, values });
    const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
    for (const n of [1, 2, 3]) await run("INSERT INTO teams (id) VALUES ($1)", id(n));
    await run("INSERT INTO members (id, team_id) VALUES ($1, $2)", id(4), id(1));
    await run("INSERT INTO notes (id, team_id) VALUES ($1, $2)", id(5), id(1));
    await run("INSERT INTO invites (id, team_id) VALUES ($1, $2)", id(6), id(2));
    await run("INSERT INTO requests (id, team_id) VALUES ($1, $2)", id(7), id(3));
    await run("DELETE FROM teams WHERE id = $1", id(1));
    await expect(run("DELETE FROM teams WHERE id = $1", id(2))).rejects.toThrow(/foreign key/);
    await expect(run("DELETE FROM teams WHERE id = $1", id(3))).rejects.toThrow(/foreign key/);
    const rows = async (table: string) =>
      (await pool.query({ text: `SELECT id, team_id FROM ${table}` })).rows;
    expect([await rows("members"), await rows("notes")]).toEqual([
      [],
      [{ id: id(5), team_id: null }],
    ]);
  });
});
