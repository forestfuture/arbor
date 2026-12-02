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

    // migrate wrote it already, and this run reads it back the same.
    expect([code, output]).toEqual([0, "src/db/schema.ts is up to date (1 table)"]);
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
        "HYPERDRIVE has pending migrations: 3_tags.sql. Run `arbor migrate` first\nKept src/db/schema.ts as it was",
    });
    expect(written.code).toBe(0);
    expect(readFileSync(join(cwd, "src/db/schema.ts"), "utf8")).toContain(
      "\n// Latest migration: 2_posts.sql\n",
    );
  });

  // As after switching to a branch without it: a version no file has keeps its number.
  test("writes a migration the database applied that the folder doesn't have, with a note", async () => {
    const { url } = await schemas();
    const cwd = writePgProject(
      scratch("pg-schema-", true),
      { HYPERDRIVE: { url } },
      {
        "migrations/1_users.sql": "CREATE TABLE users (id UUID PRIMARY KEY);",
        "migrations/2_posts.sql": "CREATE TABLE posts (id UUID PRIMARY KEY);",
      },
    );
    await migratePgProject(cwd);
    rmSync(join(cwd, "migrations/2_posts.sql"));
    rmSync(join(cwd, "src/db/schema.ts"));

    const { code, output } = await run(cwd);

    expect(code).toBe(0);
    expect(output).toContain(
      "HYPERDRIVE's local database has applied migrations that aren't in migrations/ (2); the schema includes what they did",
    );
    expect(readFileSync(join(cwd, "src/db/schema.ts"), "utf8")).toContain("export const posts = {");
  });

  test("refuses a database it can't connect to, saying what to do", async () => {
    const { url } = await schemas();
    const missing = new URL(url);
    missing.pathname = "/arbor_no_such_database";
    const cwd = writePgProject(
      scratch("pg-schema-", true),
      { HYPERDRIVE: { url: missing.href } },
      { "migrations/1_users.sql": "CREATE TABLE users (id UUID PRIMARY KEY);" },
    );

    const { code, output } = await run(cwd);

    expect(code).toBe(1);
    expect(output).toMatch(/^Couldn't connect to .*; start the server, or create the database/);
  });

  // A record of another shape, such as Wrangler's renamed with migrations_table, isn't one (#691).
  test("refuses a schema_migrations without a version column", async () => {
    const { url, pool } = await schemas();
    await pool.query({
      text: "CREATE TABLE schema_migrations (id INTEGER PRIMARY KEY, name TEXT, applied_at TIMESTAMP)",
    });
    const cwd = writePgProject(
      scratch("pg-schema-", true),
      { HYPERDRIVE: { url } },
      { "migrations/1_users.sql": "CREATE TABLE users (id UUID PRIMARY KEY);" },
    );

    const { code, output } = await run(cwd);

    expect([code, output]).toEqual([
      1,
      "schema_migrations has no version column, so it isn't the record `arbor migrate` keeps of the migrations it applied; rename it, then run `arbor migrate` again\nWrote nothing to src/db/schema.ts",
    ]);
  });

  test("reads the versions of a schema_migrations further along the search path, as the database finds it", async () => {
    const [own, other] = [await schemas(), await schemas()];
    const nameOf = ({ url }: { url: string }) =>
      new URL(url).searchParams.get("options")!.replace("-c search_path=", "");
    await own.pool.query({ text: "CREATE TABLE users (id UUID PRIMARY KEY)" });
    await other.pool.query({ text: "CREATE TABLE schema_migrations (version TEXT PRIMARY KEY)" });
    await other.pool.query({ text: "INSERT INTO schema_migrations (version) VALUES ('1')" });
    const url = new URL(own.url);
    url.searchParams.set("options", `-c search_path=${nameOf(own)},${nameOf(other)}`);
    const cwd = writePgProject(
      scratch("pg-schema-", true),
      { HYPERDRIVE: { url: url.href } },
      { "migrations/1_users.sql": "CREATE TABLE users (id UUID PRIMARY KEY);" },
    );

    const { code, output } = await run(cwd);

    expect(code).toBe(0);
    expect(output).toContain("Wrote src/db/schema.ts (1 table)");
  });

  test("never reads the remote database: an entry with only remoteUrl is refused", async () => {
    const { url } = await schemas();
    const cwd = writePgProject(
      scratch("pg-schema-", true),
      { HYPERDRIVE: { remoteUrl: url } },
      { "migrations/1_users.sql": "CREATE TABLE users (id UUID PRIMARY KEY);" },
    );

    const { code, output } = await run(cwd);

    expect(code).toBe(1);
    expect(output).toContain("arbor schema needs");
  });
});
