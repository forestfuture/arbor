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

  test("a text column is TEXT, read as a string with its default (#679)", async () => {
    const cwd = await project();

    await generate(cwd, ["model", "Post", "body:text!", "summary:text=none"]);

    expect(read(cwd, "migrations/20261108090503_create_posts.sql")).toContain(
      "  body TEXT NOT NULL,\n  summary TEXT DEFAULT 'none',\n",
    );
    await migratePgProject(cwd);
    expect(await runSchema({ cwd }, () => {})).toBe(0);
    const schema = read(cwd, "src/db/schema.ts");
    expect(schema).toContain('body: { type: "string", null: false },');
    expect(schema).toContain('summary: { type: "string", default: () => "none" },');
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

// Indexes on several columns and a reference's ON DELETE, which `arbor g`'s syntax doesn't give, on Postgres (#746).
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
    const { rows } = await pool.query({
      text: "SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() AND tablename = 'people' AND indexname <> 'people_pkey'",
    });
    expect(rows).toEqual([{ indexname: "index_people_on_team_and_role" }]);
  });
  const team = "00000000-0000-4000-8000-000000000001";
  const member = "00000000-0000-4000-8000-000000000002";
  const deleteTeam = { text: "DELETE FROM teams WHERE id = $1", values: [team] };

  /** A team and a member of it, whose reference does `onDelete` when the team is deleted. */
  async function teamWithMember(onDelete: ColumnArg["onDelete"]) {
    const pool = await applied(
      { name: "CreateTeams", columns: [], keys: none, options: { timestamps: false } },
      {
        name: "CreateMembers",
        columns: [reference("team", onDelete)],
        keys: new Map([["teams", "UUID"]]),
        options: { timestamps: false },
      },
    );
    await pool.query({ text: "INSERT INTO teams (id) VALUES ($1)", values: [team] });
    await pool.query({
      text: "INSERT INTO members (id, team_id) VALUES ($1, $2)",
      values: [member, team],
    });
    return pool;
  }

  test.each([
    { onDelete: "cascade", does: "removes the row", left: [] },
    { onDelete: "set null", does: "clears the reference", left: [{ id: member, team_id: null }] },
  ] as const)("a reference's ON DELETE $onDelete $does", async ({ onDelete, left }) => {
    const pool = await teamWithMember(onDelete);
    await pool.query(deleteTeam);
    expect((await pool.query({ text: "SELECT id, team_id FROM members" })).rows).toEqual(left);
  });

  test.each(["restrict", "no action"] as const)(
    "a reference's ON DELETE %s refuses to delete the row it points at",
    async (onDelete) => {
      const pool = await teamWithMember(onDelete);
      await expect(pool.query(deleteTeam)).rejects.toThrow(/foreign key/);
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
    await pool.query({
      text: "INSERT INTO tokens (id) VALUES ($1), ($2), ($3)",
      values: [long, "Ab", "ab"],
    });
    const { rows } = await pool.query({
      text: "SELECT id FROM tokens WHERE id = $1",
      values: ["ab"],
    });
    expect(rows).toEqual([{ id: "ab" }]);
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
    await pool.query({ text: "INSERT INTO users (id) VALUES ('Ab')" });
    await pool.query({ text: "INSERT INTO sessions (id, user_id) VALUES ('s', 'Ab')" });
    await expect(
      pool.query({ text: "INSERT INTO sessions (id, user_id) VALUES ('t', 'ab')" }),
    ).rejects.toThrow(/foreign key/);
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
    await pool.query({ text: "INSERT INTO orders (id) VALUES (7)" });
    await pool.query({ text: "INSERT INTO lines (order_id) VALUES (7)" });
    const { rows } = await pool.query({ text: "SELECT order_id FROM lines" });
    expect(rows).toEqual([{ order_id: "7" }]);
  });
});
