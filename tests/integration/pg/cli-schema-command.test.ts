import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { runSchema } from "../../../packages/arbor/cli/schema/command.ts";
import { migratePgProject, pgSchemas, writePgProject } from "../../support/pg-project.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();
const schemas = pgSchemas();

/** Runs `arbor schema` in the project, collecting what it prints. */
async function run(cwd: string, options: Parameters<typeof runSchema>[0] = {}) {
  const output: string[] = [];
  const code = await runSchema({ cwd, ...options }, (line) => output.push(line));
  return { code, output: output.join("\n") };
}

// `arbor schema` on a Postgres project (#285).
describe("arbor schema, on Postgres", () => {
  test("writes the schema from the migrated database, naming the PostgreSQL adapter and the binding", async () => {
    const { url } = await schemas();
    const cwd = writePgProject(
      scratch("pg-schema-", true),
      { HYPERDRIVE: { url } },
      {
        "migrations/20261108090503_create_users.sql":
          "CREATE TABLE users (id UUID PRIMARY KEY, email TEXT NOT NULL, admin BOOLEAN NOT NULL DEFAULT false);",
      },
    );
    await migratePgProject(cwd);

    const { code, output } = await run(cwd);

    expect([code, output]).toEqual([
      0,
      "Wrote src/db/schema.ts (1 table) from migrations/\nWrote src/models/application-record.ts",
    ]);
    const schema = readFileSync(join(cwd, "src/db/schema.ts"), "utf8");
    expect(schema).toContain('import { postgresql } from "@forestfuture/arbor/postgresql";');
    expect(schema).toContain('adapter: postgresql({ binding: "HYPERDRIVE" }),');
    expect(schema).toContain("export const users = {");
    expect(schema).toContain('admin: { type: "boolean", null: false, default: () => false },');
    expect((await run(cwd, { check: true })).code).toBe(0);
  });

  test("with several databases, writes one schema each, from each one's database", async () => {
    const [users, logs] = [await schemas(), await schemas()];
    const cwd = writePgProject(
      scratch("pg-schema-", true),
      { HYPERDRIVE: { url: users.url }, LOGS: { url: logs.url, migrationsDir: "db/logs" } },
      {
        "migrations/1_users.sql": "CREATE TABLE users (id UUID PRIMARY KEY);",
        "db/logs/1_entries.sql": "CREATE TABLE entries (id BIGINT PRIMARY KEY);",
      },
    );
    await migratePgProject(cwd);

    const { code } = await run(cwd);

    expect(code).toBe(0);
    expect(readFileSync(join(cwd, "src/db/LOGS.ts"), "utf8")).toContain(
      'adapter: postgresql({ binding: "LOGS" }),',
    );
    expect(readFileSync(join(cwd, "src/db/HYPERDRIVE.ts"), "utf8")).toContain("users");
    expect(readFileSync(join(cwd, "src/db/HYPERDRIVE.ts"), "utf8")).not.toContain("entries");
  });

  // Postgres records versions; the schema names the files they're from.
  test("refuses pending migrations by file, and names the latest one applied in the header", async () => {
    const { url } = await schemas();
    const cwd = writePgProject(
      scratch("pg-schema-", true),
      { HYPERDRIVE: { url } },
      {
        "migrations/01_users.sql": "CREATE TABLE users (id UUID PRIMARY KEY);",
        "migrations/2_posts.sql": "CREATE TABLE posts (id UUID PRIMARY KEY);",
      },
    );
    await migratePgProject(cwd);
    writeFileSync(join(cwd, "migrations/3_tags.sql"), "CREATE TABLE tags (id UUID PRIMARY KEY);");

    const pending = await run(cwd);
    rmSync(join(cwd, "migrations/3_tags.sql"));
    const written = await run(cwd);

    expect(pending).toEqual({
      code: 1,
      output:
        "HYPERDRIVE has pending migrations: 3_tags.sql. Run `arbor migrate` first\nWrote nothing to src/db/schema.ts",
    });
    expect(written.code).toBe(0);
    expect(readFileSync(join(cwd, "src/db/schema.ts"), "utf8")).toContain(
      "\n// Latest migration: 2_posts.sql\n",
    );
  });
});
