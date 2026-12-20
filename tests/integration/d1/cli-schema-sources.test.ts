import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { runSchema } from "../../../packages/arbor/cli/schema/command.ts";
import { d1Config } from "../../support/d1-config.ts";
import { migrateLocalD1 } from "../../support/local-d1.ts";
import {
  generatedSchema,
  noConfig,
  runMigrated,
  schemaProjects,
  wranglerJsonc,
  writeMigration,
} from "../../support/schema-project.ts";

const { project } = schemaProjects();

describe("arbor schema", () => {
  test("migrations apply in the order of their leading numbers, as Wrangler applies them", async () => {
    const cwd = project({
      "wrangler.jsonc": wranglerJsonc,
      "migrations/9_create_users.sql": "CREATE TABLE users (id TEXT PRIMARY KEY);",
      "migrations/10_add_bio.sql": "ALTER TABLE users ADD COLUMN bio TEXT;",
    });

    const { code } = await runMigrated(cwd);

    expect(code).toBe(0);
    expect(generatedSchema(cwd)).toContain('  bio: "string",');
  });

  test("first notes a D1 database arbor.jsonc doesn't name", async () => {
    const cwd = project({
      "arbor.jsonc": d1Config("DB"),
      "wrangler.jsonc": JSON.stringify({ d1_databases: [{ binding: "DB" }, { binding: "LOGS" }] }),
      "migrations/0001_create_users.sql": "CREATE TABLE users (id TEXT PRIMARY KEY);",
    });

    const { code, output } = await runMigrated(cwd);

    expect(code).toBe(0);
    expect(output.split("\n")[0]).toBe(
      "Note: wrangler.jsonc has the D1 database LOGS, which arbor.jsonc doesn't name; run `npx arbor init` to add it",
    );
  });

  test("no Wrangler config, or no D1 database in it, says so", async () => {
    const config = { "arbor.jsonc": d1Config("DB") };

    expect(await runMigrated(project({ "readme.md": "" }))).toEqual({ code: 1, output: noConfig });
    expect(await runMigrated(project(config))).toEqual({
      code: 1,
      output: "No wrangler.jsonc, wrangler.json or wrangler.toml beside arbor.jsonc",
    });
    expect(await runMigrated(project({ ...config, "wrangler.jsonc": "{}" }))).toEqual({
      code: 1,
      output: "arbor.jsonc names DB, which isn't in wrangler.jsonc's d1_databases",
    });
  });

  test("a Wrangler config it can't use says why", async () => {
    const config = { "arbor.jsonc": d1Config("DB") };

    expect(
      await runMigrated(
        project({ ...config, "wrangler.jsonc": '{ /* never closed "d1_databases": [] }' }),
      ),
    ).toEqual({
      code: 1,
      output: "wrangler.jsonc couldn't be read: Unterminated /* comment",
    });
    expect(
      await runMigrated(
        project({ ...config, "wrangler.jsonc": '{ "d1_databases": [{ "database_name": "x" }] }' }),
      ),
    ).toEqual({
      code: 1,
      output: "wrangler.jsonc has a d1_databases entry with no binding",
    });
  });

  test("reads wrangler.toml's spaced and commented headers, and its escaped strings", async () => {
    const cwd = project({
      "wrangler.toml": `[[ d1_databases ]] # the app's database
binding = "DB"
migrations_dir = "db\\u002Fmigrate"
`,
      "db/migrate/0001.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY);",
    });

    expect(await runMigrated(cwd)).toMatchObject({
      code: 0,
      output: expect.stringMatching(/^Wrote/),
    });
  });

  test("reads nested migrations through the config's migrations_pattern", async () => {
    const cwd = project({
      "wrangler.jsonc": `{ "d1_databases": [{ "binding": "DB", "migrations_pattern": "migrations/*/migration.sql" }] }`,
      "migrations/0001_init/migration.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY);",
      "migrations/0002_bio/migration.sql": "ALTER TABLE users ADD COLUMN bio TEXT;",
      "migrations/0002_bio/notes.md": "Not a migration.",
    });

    const { code } = await runMigrated(cwd);

    const schema = generatedSchema(cwd);
    expect(code).toBe(0);
    expect(schema).toContain('  bio: "string",');
  });

  test("migrations from Drizzle get notes on the columns worth checking", async () => {
    const cwd = project({
      "wrangler.jsonc": `{ "d1_databases": [{ "binding": "DB", "migrations_dir": "drizzle" }] }`,
      "drizzle.config.ts": "export default {};",
      "drizzle/0000_init.sql":
        "CREATE TABLE posts (id INTEGER PRIMARY KEY, published_at INTEGER);\n--> statement-breakpoint\nCREATE INDEX i ON posts (published_at);",
    });

    const { code, output } = await runMigrated(cwd);

    expect(code).toBe(0);
    expect(output.split("\n").slice(2)).toEqual([
      expect.stringMatching(
        /^Note: these migrations look like Drizzle's\. Some columns may convert/,
      ),
      'Note: posts.published_at: read as an integer; if it holds a Unix timestamp, override it in its Model as { type: "datetime", storage: "unixSeconds" ("timestamp") or "unixMilliseconds" ("timestamp_ms") }',
    ]);
  });

  test("with datetimeStorage, a Drizzle INTEGER …_at column is read as a datetime and gets no note (#915)", async () => {
    const cwd = project({
      "wrangler.jsonc": `{ "d1_databases": [{ "binding": "DB", "migrations_dir": "drizzle" }] }`,
      "arbor.jsonc": JSON.stringify({
        databases: { DB: { adapter: "d1", datetimeStorage: "unixMilliseconds" } },
      }),
      "drizzle.config.ts": "export default {};",
      "drizzle/0000_init.sql": "CREATE TABLE posts (id INTEGER PRIMARY KEY, published_at INTEGER);",
    });

    const { code, output } = await runMigrated(cwd);

    expect(code).toBe(0);
    expect(output).not.toContain("posts.published_at");
    expect(generatedSchema(cwd)).toContain(
      '  publishedAt: { type: "datetime", storage: "unixMilliseconds" },',
    );
  });

  test("a Prisma migration's CURRENT_TIMESTAMP default is noted through the command (#143)", async () => {
    const cwd = project({
      "wrangler.jsonc": `{ "d1_databases": [{ "binding": "DB", "migrations_dir": "migrations" }] }`,
      "prisma/schema.prisma": "model Post { id Int @id }",
      "migrations/0001_init.sql":
        'CREATE TABLE "Post" ("id" INTEGER NOT NULL PRIMARY KEY, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP);',
    });

    const { code, output } = await runMigrated(cwd);

    expect(code).toBe(0);
    expect(output).toContain(
      "Note: Post.createdAt: its default writes the database's own date text (2026-10-12 06:38:30)",
    );
  });

  test("Wrangler's own migrations get no note for a CURRENT_TIMESTAMP default, since it's a hint (#143)", async () => {
    const cwd = project({
      "wrangler.jsonc": `{ "d1_databases": [{ "binding": "DB", "migrations_dir": "migrations" }] }`,
      "migrations/0001_init.sql":
        "CREATE TABLE posts (id INTEGER PRIMARY KEY, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP);",
    });

    const { code, output } = await runMigrated(cwd);

    expect(code).toBe(0);
    expect(output).not.toContain("date text");
  });

  test("notes come with a file that's written, not again when it's up to date, or with --check", async () => {
    const cwd = project({
      "wrangler.jsonc": wranglerJsonc,
      "drizzle.config.ts": "export default {};",
      "migrations/0000_init.sql":
        "CREATE TABLE posts (id INTEGER PRIMARY KEY, published_at INTEGER);",
    });

    const first = await runMigrated(cwd);
    const again = await runMigrated(cwd);
    const checked = await runMigrated(cwd, { check: true });

    expect(first.output).toContain("Note: posts.published_at");
    expect(again.output).toBe("src/db/schema.ts is up to date (1 table)");
    expect(checked.output).toBe("src/db/schema.ts is up to date");
  });

  test("migrations in folders, as Drizzle writes them, get the hint to set migrations_pattern", async () => {
    const cwd = project({
      "wrangler.jsonc": wranglerJsonc,
      "migrations/0000_init/migration.sql": "CREATE TABLE posts (id INTEGER PRIMARY KEY);",
    });

    expect((await runMigrated(cwd)).output).toBe(`Wrote src/db/schema.ts (0 tables) from migrations/
Wrote src/models/application-record.ts
Note: migrations/ has its migrations in folders, as Drizzle writes them; set migrations_pattern to "migrations/*/migration.sql" in wrangler.jsonc, so they're read`);
  });

  test("refuses a project whose local database isn't there yet, saying to migrate it", async () => {
    const cwd = project({
      "wrangler.jsonc": wranglerJsonc,
      "migrations/0001.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY);",
    });
    const output: string[] = [];

    const code = await runSchema({ cwd }, (line) => output.push(line));

    expect(code).toBe(1);
    expect(output[0]).toBe(
      "DB has no local database in .wrangler/state: run `arbor migrate` first",
    );
    expect(existsSync(join(cwd, "src/db/schema.ts"))).toBe(false);
  });

  test("refuses migrations the local database hasn't applied, naming them", async () => {
    const cwd = project({
      "wrangler.jsonc": wranglerJsonc,
      "migrations/0001.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY);",
    });
    await runMigrated(cwd);
    writeMigration(cwd, "ALTER TABLE users ADD COLUMN name TEXT;");
    writeFileSync(join(cwd, "migrations/0003.sql"), "CREATE TABLE tags (id INTEGER PRIMARY KEY);");
    const output: string[] = [];

    const code = await runSchema({ cwd }, (line) => output.push(line));
    const checked = await runSchema({ cwd, check: true }, (line) => output.push(line));

    expect([code, checked]).toEqual([1, 1]);
    expect(output).toEqual([
      "DB has pending migrations: 0002.sql, 0003.sql. Run `arbor migrate` first",
      "Kept src/db/schema.ts as it was",
      "DB has pending migrations: 0002.sql, 0003.sql. Run `arbor migrate` first",
      "Kept src/db/schema.ts as it was",
    ]);
  });

  // Drizzle's migrator or Prisma may have run them already, where `arbor migrate` would run them again (#904).
  test("says to mark them as applied if Drizzle already ran them, when the project uses Drizzle", async () => {
    const cwd = project({
      "wrangler.jsonc": wranglerJsonc,
      "drizzle.config.ts": "export default {};\n",
      "migrations/0001.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY);",
    });
    await runMigrated(cwd);
    writeMigration(cwd, "ALTER TABLE users ADD COLUMN name TEXT;");
    const output: string[] = [];

    expect(await runSchema({ cwd }, (line) => output.push(line))).toBe(1);
    expect(output[0]).toBe(
      "DB has pending migrations: 0002.sql. If Drizzle already ran them, mark them as applied with `arbor migrate --mark-applied`; otherwise run `arbor migrate`",
    );
  });

  // As after switching to a branch without them.
  test("writes migrations the local database applied that the folder doesn't have, with a note", async () => {
    const cwd = project({
      "wrangler.jsonc": wranglerJsonc,
      "migrations/0001.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY);",
      "migrations/0002.sql": "ALTER TABLE users ADD COLUMN name TEXT;",
    });
    await migrateLocalD1(cwd);
    rmSync(join(cwd, "migrations/0002.sql"));

    const { code, output } = await runMigrated(cwd);

    expect([code, output.split("\n").at(-1)]).toEqual([
      0,
      "Note: DB's local database has applied migrations that aren't in migrations/ (0002.sql); the schema includes what they did",
    ]);
    expect(generatedSchema(cwd)).toContain('  name: "string",');
  });

  test("names the latest migration applied in its header, outside the fingerprint", async () => {
    const cwd = project({
      "wrangler.jsonc": wranglerJsonc,
      "migrations/0001.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY);",
    });
    await runMigrated(cwd);
    const first = generatedSchema(cwd);
    writeMigration(cwd, "CREATE INDEX users_id ON users (id);");

    const { output } = await runMigrated(cwd);

    expect(first.split("\n").slice(0, 3)).toEqual([
      "// Generated by `arbor schema` from migrations/ — don't edit.",
      "// Latest migration: 0001.sql",
      expect.stringMatching(/^\/\/ schema: [0-9a-f]{12}$/),
    ]);
    expect(output).toBe("Wrote src/db/schema.ts (1 table) from migrations/");
    expect(generatedSchema(cwd)).toBe(first.replace("0001.sql", "0002.sql"));
  });
});
