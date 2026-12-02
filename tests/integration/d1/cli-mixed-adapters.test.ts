import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { PassThrough } from "node:stream";
import { runGenerate } from "../../../packages/arbor/cli/generate/command.ts";
import { runMigrate } from "../../../packages/arbor/cli/migrate/command.ts";
import { runSchema } from "../../../packages/arbor/cli/schema/command.ts";
import { migrateLocalD1 } from "../../support/local-d1.ts";
import { writePgProject, type PgDatabases } from "../../support/pg-project.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();

/** A Wrangler config binding these D1 databases. */
const wrangler = (...bindings: string[]) =>
  JSON.stringify({ d1_databases: bindings.map((binding) => ({ binding, database_id: "x" })) });

/**
 * A project with a D1 database, `DB`, reading `migrations/`, and a Postgres one, `HYPERDRIVE`,
 * reading `pg-migrations/`, plus these files; or with `databases` in their place.
 */
function mixedProject(files: Record<string, string> = {}, databases?: PgDatabases): string {
  return writePgProject(
    scratch("mixed-"),
    databases ?? { DB: { adapter: "d1" }, HYPERDRIVE: { migrationsDir: "pg-migrations" } },
    {
      "wrangler.jsonc": wrangler("DB"),
      "migrations/0001_posts.sql": "CREATE TABLE posts (id INTEGER PRIMARY KEY, title TEXT);",
      "pg-migrations/1_users.sql": "CREATE TABLE users (id UUID PRIMARY KEY, admin BOOLEAN);",
      ...files,
    },
  );
}

/** Runs a command in the project, collecting what it prints. */
async function run(
  command: (options: { cwd: string }, print: (line: string) => void) => Promise<number>,
  cwd: string,
) {
  const lines: string[] = [];
  const code = await command({ cwd }, (line) => lines.push(line));
  return { code, output: lines.join("\n") };
}

const read = (cwd: string, path: string) => readFileSync(join(cwd, path), "utf8");

/** The SQL of the migration in `folder` whose name ends with `suffix`. */
function migration(cwd: string, folder: string, suffix: string): string {
  const name = readdirSync(join(cwd, folder)).find((each) => each.endsWith(suffix));
  return name === undefined ? `no ${suffix} in ${folder}` : read(cwd, join(folder, name));
}

/** `migrate` on the database `--database` names, if any: its code, its lines, and Wrangler's output. */
async function migrating(cwd: string, database?: string) {
  const output = new PassThrough();
  let applied = "";
  output.on("data", (chunk: Buffer) => (applied += chunk.toString()));
  const said: string[] = [];
  const io = { input: new PassThrough(), output, terminal: false };
  const code = await runMigrate({ cwd, database }, (line) => said.push(line), io);
  return { code, said, applied };
}

/** `g model <name> name:string` in the project, on the database `--database` names, if any. */
const generate =
  (name: string, database?: string) => (options: { cwd: string }, print: (line: string) => void) =>
    runGenerate({ ...options, kind: "model", name, columns: ["name:string"], database }, print);

// One project, databases on different adapters: each read by its own adapter's plugin (#305).
// What needs no Postgres server: tests/integration/pg/cli-mixed-adapters.test.ts has the rest.
describe("a project whose databases use different adapters", () => {
  test("one database's schema that can't be read leaves the other's written", async () => {
    const cwd = mixedProject();
    await migrateLocalD1(cwd);

    const { code, output } = await run(runSchema, cwd);

    expect(code).toBe(1);
    expect(output).toContain("Wrote src/db/DB.ts (1 table) from migrations/");
    expect(output).toContain("HYPERDRIVE has no url");
    expect(output).toContain("Wrote nothing to src/db/HYPERDRIVE.ts");
  });

  test("g --database HYPERDRIVE writes a migration in Postgres's types", async () => {
    const cwd = mixedProject();

    expect((await run(generate("Product", "HYPERDRIVE"), cwd)).code).toBe(0);

    expect(migration(cwd, "pg-migrations", "_create_products.sql")).toMatch(/id UUID PRIMARY KEY/);
  });

  test("g --database DB writes a migration in SQLite's types", async () => {
    const cwd = mixedProject();

    expect((await run(generate("Tag", "DB"), cwd)).code).toBe(0);

    expect(migration(cwd, "migrations", "_create_tags.sql")).toMatch(/id TEXT PRIMARY KEY/);
  });

  test("g without --database writes for the first database, in its adapter's types", async () => {
    const cwd = mixedProject();

    expect((await run(generate("Product"), cwd)).code).toBe(0);

    expect(migration(cwd, "migrations", "_create_products.sql")).toMatch(/id TEXT PRIMARY KEY/);
  });

  test("migrate --database DB applies D1's migrations through Wrangler, then writes its schema", async () => {
    const cwd = mixedProject();

    const migrated = await migrating(cwd, "DB");

    expect(migrated).toEqual({
      code: 0,
      said: ["Wrote src/db/DB.ts (1 table) from migrations/", "Wrote src/models/db-record.ts"],
      applied: expect.stringContaining("0001_posts.sql"),
    });
  }, 120_000);

  test("migrate without --database migrates DB, then stops at HYPERDRIVE, which has no url", async () => {
    const cwd = mixedProject();

    const { code, said, applied } = await migrating(cwd);

    expect([code, said]).toEqual([
      1,
      ["Wrote src/db/DB.ts (1 table) from migrations/", "Wrote src/models/db-record.ts"],
    ]);
    expect(applied).toContain("0001_posts.sql");
    expect(applied).toContain("HYPERDRIVE has no url");
  }, 120_000);
});
