import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { runWrangler } from "../../../packages/arbor/cli/adapters/d1/wrangler-cli.ts";
import { runSchema } from "../../../packages/arbor/cli/schema/command.ts";
import { migrateProjects, migrated, shopDb, tablesIn } from "../../support/migrate-project.ts";
import { generatedSchema } from "../../support/schema-project.ts";

const project = migrateProjects();

/** Runs the project's Wrangler with these arguments, as a person would; what it printed, or why it failed. */
async function wrangler(cwd: string, args: string[]): Promise<string> {
  let printed = "";
  const run = { cwd, configFile: join(cwd, "wrangler.jsonc"), command: "migrate" };
  const code = await runWrangler({ ...run, args, output: (text) => (printed += text) });
  if (code !== 0) throw new Error(printed);
  return printed;
}

// `arbor migrate` applies pending migrations through the adapter (#278).
describe("migrate", () => {
  test("applies the pending migrations to the local database, through the project's Wrangler", async () => {
    const cwd = project();

    const { code, printed } = await migrated(cwd);

    expect([code, printed]).toEqual([0, expect.stringContaining("0001_create_users.sql")]);
    expect(await tablesIn(cwd, shopDb, "migrations")).toEqual(["users"]);
  }, 120_000);

  // Wrangler's record of another tool's migrations written by hand, as before --mark-applied (#902).
  test("applies none of the migrations another tool applied, once Wrangler's record names them", async () => {
    const cwd = project();
    const createUsers = "CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL)";
    await wrangler(cwd, ["d1", "execute", "shop", "--local", "--command", createUsers]);
    await wrangler(cwd, ["d1", "migrations", "list", "shop", "--local"]);
    const record = "INSERT INTO d1_migrations (name) VALUES ('0001_create_users.sql')";
    await wrangler(cwd, ["d1", "execute", "shop", "--local", "--command", record]);

    const { code, printed } = await migrated(cwd);

    expect([code, printed]).toEqual([0, expect.stringContaining("No migrations to apply")]);
  }, 120_000);

  // For migrations another tool ran (#903): Wrangler's record names them, so Wrangler skips them too.
  describe("--mark-applied", () => {
    test("records each pending migration in Wrangler's record without running it, then writes the schema", async () => {
      const cwd = project();
      const createUsers = "CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL)";
      await wrangler(cwd, ["d1", "execute", "shop", "--local", "--command", createUsers]);

      const marked = await migrated(cwd, { markApplied: true });
      const again = await migrated(cwd, { markApplied: true });
      const applied = await migrated(cwd);

      expect([marked.code, marked.printed]).toEqual([
        0,
        "Local database DB (.wrangler/state)\nMarked 0001_create_users.sql as applied\n",
      ]);
      expect(marked.lines).toContain("Wrote src/db/schema.ts (1 table) from migrations/");
      expect(again.printed).toBe("Local database DB (.wrangler/state)\nNo migrations to mark\n");
      expect([applied.code, applied.printed]).toEqual([
        0,
        expect.stringContaining("No migrations to apply"),
      ]);
    }, 120_000);

    test("names a migration in a folder as Wrangler does, by its path in the migrations folder", async () => {
      const cwd = project({
        migrations_dir: "migrations",
        migrations_pattern: "migrations/*/migration.sql",
      });
      rmSync(join(cwd, "migrations/0001_create_users.sql"));
      mkdirSync(join(cwd, "migrations/20261012063830_init"));
      const createLogs = "CREATE TABLE logs (id INTEGER PRIMARY KEY, line TEXT)";
      writeFileSync(join(cwd, "migrations/20261012063830_init/migration.sql"), `${createLogs};\n`);
      await wrangler(cwd, ["d1", "execute", "shop", "--local", "--command", createLogs]);

      const marked = await migrated(cwd, { markApplied: true });
      const applied = await migrated(cwd);

      expect(marked.printed).toContain("Marked 20261012063830_init/migration.sql as applied\n");
      expect([applied.code, applied.printed]).toEqual([
        0,
        expect.stringContaining("No migrations to apply"),
      ]);
    }, 120_000);

    // Wrangler makes an empty one for a binding with no state of its own, as when another has state.
    test("refuses a database with no tables, which nothing has migrated, and records nothing", async () => {
      const cwd = project();
      await wrangler(cwd, ["d1", "execute", "shop", "--local", "--command", "SELECT 1"]);

      const marked = await migrated(cwd, { markApplied: true });
      const applied = await migrated(cwd);

      expect([marked.code, marked.printed]).toEqual([
        1,
        "Local database DB (.wrangler/state)\nDB's database has no tables, so nothing has run its migrations: run `arbor migrate`\n",
      ]);
      expect(applied.printed).not.toContain("No migrations to apply");
      expect(applied.printed).toContain("0001_create_users.sql");
    }, 120_000);

    test("refuses a project with no local database yet, which nothing has migrated", async () => {
      const { code, printed } = await migrated(project(), { markApplied: true });

      expect([code, printed]).toEqual([
        1,
        "DB has no local database in .wrangler/state: run `arbor migrate` first\n",
      ]);
    });
  });

  test("then writes the schema, as arbor schema does", async () => {
    const cwd = project();

    const { code, lines } = await migrated(cwd);

    expect([code, lines]).toEqual([
      0,
      [
        "Wrote src/db/schema.ts (1 table) from migrations/",
        "Wrote src/models/application-record.ts",
      ],
    ]);
    expect(generatedSchema(cwd)).toContain("// Latest migration: 0001_create_users.sql\n");
  }, 120_000);

  test("has nothing to do the second time, and leaves the schema as it is", async () => {
    const cwd = project();
    await migrated(cwd);
    writeFileSync(join(cwd, "src/db/schema.ts"), "// Edited\n");

    const { code, printed, lines } = await migrated(cwd);

    expect([code, lines]).toEqual([0, []]);
    expect(printed).not.toContain("0001_create_users.sql │");
    expect(generatedSchema(cwd)).toBe("// Edited\n");
  }, 120_000);

  test("says why it can't write the schema of a database it migrated, and exits 1", async () => {
    const cwd = project();
    writeFileSync(join(cwd, "migrations/0002_create_logs.sql"), "CREATE TABLE logs (line TEXT);\n");

    const { code, lines } = await migrated(cwd);

    expect(code).toBe(1);
    expect(lines.join("\n")).toContain("logs: no primary key");
    expect(existsSync(join(cwd, "src/db/schema.ts"))).toBe(false);
    // A run with nothing to apply leaves it to `arbor schema` to say so again.
    expect(await migrated(cwd)).toMatchObject({ code: 0, lines: [] });
  }, 120_000);

  // For CI: a fresh database is migrated, and the committed schema checked against it.
  test("--check applies the migrations, then checks the schema instead of writing it", async () => {
    const cwd = project();
    await migrated(cwd);
    writeFileSync(
      join(cwd, "migrations/0002_add_name_to_users.sql"),
      "ALTER TABLE users ADD COLUMN name TEXT;\n",
    );
    const committed = generatedSchema(cwd);

    const stale = await migrated(cwd, { check: true });
    const written: string[] = [];
    await runSchema({ cwd }, (line) => written.push(line));
    const current = await migrated(cwd, { check: true });

    expect([stale.code, stale.lines]).toEqual([
      1,
      ["src/db/schema.ts is out of date: run `arbor schema`"],
    ]);
    expect(stale.printed).toContain("0002_add_name_to_users.sql");
    expect(written).toEqual(["Wrote src/db/schema.ts (1 table) from migrations/"]);
    expect(generatedSchema(cwd)).not.toBe(committed);
    expect([current.code, current.lines]).toEqual([0, ["src/db/schema.ts is up to date"]]);
  }, 120_000);

  test("--check is refused with --remote", async () => {
    const { code, lines } = await migrated(project(), { check: true, remote: true, yes: true });

    expect([code, lines]).toEqual([1, ["--check only goes with a local migrate, not --remote"]]);
  });

  test("writes the schema where --out and --models say, as arbor schema does", async () => {
    const cwd = project();

    const { code } = await migrated(cwd, { out: "db/schema.ts", models: "app/models" });

    expect(code).toBe(0);
    expect(existsSync(join(cwd, "db/schema.ts"))).toBe(true);
    expect(existsSync(join(cwd, "app/models/application-record.ts"))).toBe(true);
  }, 120_000);

  test("first notes a D1 database arbor.jsonc doesn't name", async () => {
    const cwd = project();
    const db = { binding: "DB", database_name: "shop", database_id: "local-shop" };
    const databases = [db, { binding: "LOGS" }];
    writeFileSync(join(cwd, "wrangler.jsonc"), JSON.stringify({ d1_databases: databases }));

    // --remote from a pipe refuses before Wrangler starts, after the notes.
    const { code, lines } = await migrated(cwd, { remote: true });

    expect([code, lines]).toEqual([
      1,
      [
        "Note: wrangler.jsonc has the D1 database LOGS, which arbor.jsonc doesn't name; run `npx arbor init` to add it",
        "Migrating a remote database asks you to confirm it: run this on a terminal, or add --yes",
      ],
    ]);
  });

  test("--remote asks for the database's name first, and does nothing when it isn't typed", async () => {
    const { code, printed, lines } = await migrated(project(), { remote: true }, "nope");

    expect(printed).toContain("Remote database DB (shop, id local-shop)");
    expect(printed).toContain("Its pending migrations are applied to it");
    expect([code, lines]).toEqual([1, ["Not migrated."]]);
  });

  test("--remote confirms the database Wrangler migrates, database_id, not a preview database", async () => {
    const cwd = project({ preview_database_id: "preview-shop" });

    const { printed } = await migrated(cwd, { remote: true }, "nope");

    expect(printed).toContain("Remote database DB (shop, id local-shop)");
    expect(printed).not.toContain("preview");
  });

  test("--remote refuses without a terminal, unless --yes", async () => {
    const { code, lines } = await migrated(project(), { remote: true });

    expect([code, lines]).toEqual([
      1,
      ["Migrating a remote database asks you to confirm it: run this on a terminal, or add --yes"],
    ]);
  });

  test("--remote refuses a database with no id, before asking", async () => {
    const { code, lines } = await migrated(project({ database_id: undefined }), { remote: true });

    expect([code, lines]).toEqual([
      1,
      ["DB has no database_id in wrangler.jsonc, which --remote needs"],
    ]);
  });
});
