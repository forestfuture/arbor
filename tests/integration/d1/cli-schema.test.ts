import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, onTestFinished, test, vi } from "vite-plus/test";
import { watchSchema } from "../../../packages/arbor/cli/schema/command.ts";
import { migrateLocalD1 } from "../../support/local-d1.ts";
import {
  generatedSchema,
  runMigrated,
  schemaProjects,
  watchPoll,
  wranglerJsonc,
  writeMigration,
} from "../../support/schema-project.ts";

const { project } = schemaProjects();

describe("arbor schema", () => {
  // The schema is read through the project's own Wrangler, so D1 needs no node:sqlite (#719).
  test("reads a local D1 on a Node without node:sqlite", async () => {
    const cwd = project({
      "wrangler.jsonc": wranglerJsonc,
      "migrations/0001_create_users.sql": "CREATE TABLE users (id TEXT PRIMARY KEY);",
    });
    await migrateLocalD1(cwd);
    const builtin = process.getBuiltinModule.bind(process);
    const noSqlite = vi
      .spyOn(process, "getBuiltinModule")
      .mockImplementation(((id: string) =>
        id === "node:sqlite" ? undefined : builtin(id)) as never);
    onTestFinished(() => noSqlite.mockRestore());

    const { code, output } = await runMigrated(cwd);

    expect({ code, output }).toEqual({
      code: 0,
      output:
        "Wrote src/db/schema.ts (1 table) from migrations/\nWrote src/models/application-record.ts",
    });
    expect(generatedSchema(cwd)).toContain("export const users = {");
  });

  test("writes src/db/schema.ts from the Wrangler config's migrations", async () => {
    const cwd = project({
      "wrangler.jsonc": wranglerJsonc,
      "migrations/0001_create_users.sql":
        "CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL);",
      "migrations/0002_add_bio.sql": "ALTER TABLE users ADD COLUMN bio TEXT;",
    });

    const { code, output } = await runMigrated(cwd);

    const schema = generatedSchema(cwd);
    expect(code).toBe(0);
    expect(output).toBe(
      "Wrote src/db/schema.ts (1 table) from migrations/\nWrote src/models/application-record.ts",
    );
    expect(readFileSync(join(cwd, "src/models/application-record.ts"), "utf8")).toContain(
      'import { schema } from "../db/schema";',
    );
    expect(schema).toContain("export const users = {");
    expect(schema).toContain('  bio: "string",');
  });

  test("reads wrangler.toml, and a database's own migrations_dir and migrations_table", async () => {
    const cwd = project({
      "wrangler.toml": `name = "app"

[[d1_databases]]
binding = "DB"
database_name = "app-db"
database_id = "x"
migrations_dir = "db/migrate"
migrations_table = "seen"
`,
      "db/migrate/0001_create.sql": "CREATE TABLE posts (id INTEGER PRIMARY KEY);",
    });

    expect((await runMigrated(cwd)).code).toBe(0);
    const schema = generatedSchema(cwd);
    expect(schema).toContain("from db/migrate/");
    expect(schema).toContain("export const posts");
    expect(schema).not.toContain("export const seen");
  });

  test("writes one file per database when there are several, each with its own base class", async () => {
    const cwd = project({
      "wrangler.json": JSON.stringify({
        d1_databases: [
          { binding: "DB", database_name: "app" },
          { binding: "ANALYTICS", database_name: "stats", migrations_dir: "analytics-migrations" },
        ],
      }),
      "migrations/0001.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY);",
      "analytics-migrations/0001.sql": "CREATE TABLE events (id INTEGER PRIMARY KEY);",
    });

    expect((await runMigrated(cwd)).code).toBe(0);
    expect(readFileSync(join(cwd, "src/db/DB.ts"), "utf8")).toContain("export const users");
    expect(readFileSync(join(cwd, "src/db/ANALYTICS.ts"), "utf8")).toContain("export const events");
    expect(existsSync(join(cwd, "src/db/schema.ts"))).toBe(false);
    expect(readFileSync(join(cwd, "src/models/db-record.ts"), "utf8")).toContain(
      'import { schema } from "../db/DB";\n',
    );
    expect(readFileSync(join(cwd, "src/models/analytics-record.ts"), "utf8")).toContain(
      "export abstract class AnalyticsRecord extends Model {",
    );
  });

  test("Models on different databases can share a modelName, as each lists its own", async () => {
    const cwd = project({
      "wrangler.json": JSON.stringify({
        d1_databases: [
          { binding: "DB", database_name: "app" },
          { binding: "ANALYTICS", database_name: "stats", migrations_dir: "analytics-migrations" },
        ],
      }),
      "migrations/0001.sql": "CREATE TABLE events (id INTEGER PRIMARY KEY);",
      "analytics-migrations/0001.sql": "CREATE TABLE events (id INTEGER PRIMARY KEY);",
    });
    await runMigrated(cwd);
    writeFileSync(
      join(cwd, "src/models/event.ts"),
      'import { DbRecord } from "./db-record";\nexport class Event extends DbRecord {}\n',
    );
    writeFileSync(
      join(cwd, "src/models/analytics-event.ts"),
      'import { AnalyticsRecord } from "./analytics-record";\n' +
        'export class AnalyticsEvent extends AnalyticsRecord {\n  static override modelName = "Event";\n}\n',
    );

    expect((await runMigrated(cwd)).code).toBe(0);
    expect(readFileSync(join(cwd, "src/db/DB.ts"), "utf8")).toContain(
      '  models: { Event: "events" },',
    );
    expect(readFileSync(join(cwd, "src/db/ANALYTICS.ts"), "utf8")).toContain(
      '  models: { Event: "events" },',
    );
  });

  test("a missing base class is written even when the schema is up to date; --check writes nothing", async () => {
    const cwd = project({
      "wrangler.jsonc": wranglerJsonc,
      "migrations/0001.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY);",
    });
    await runMigrated(cwd);
    rmSync(join(cwd, "src/models"), { recursive: true });

    expect((await runMigrated(cwd, { check: true })).output).toBe("src/db/schema.ts is up to date");
    expect(existsSync(join(cwd, "src/models"))).toBe(false);
    expect((await runMigrated(cwd)).output).toBe(
      "src/db/schema.ts is up to date (1 table)\nWrote src/models/application-record.ts",
    );
  });

  test("each binding's base class is named after it, and two that would share one are refused", async () => {
    const named = project({
      "wrangler.jsonc": '{ "d1_databases": [{ "binding": "MY_DB" }, { "binding": "Logs2" }] }',
      "migrations/0001.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY);",
    });
    const shared = project({
      "wrangler.jsonc":
        '{ "d1_databases": [{ "binding": "DB" }, { "binding": "db", "migrations_dir": "other" }] }',
    });

    expect((await runMigrated(named)).output).toContain("Wrote src/models/my-db-record.ts");
    expect(readFileSync(join(named, "src/models/logs2-record.ts"), "utf8")).toContain(
      "export abstract class Logs2Record extends Model {",
    );
    expect(await runMigrated(shared)).toEqual({
      code: 1,
      output: "The bindings DB and db would share the base class DbRecord; rename one",
    });
  });

  test("a schema file next to a folder of its name (a Drizzle schema) is refused: it would take over its imports", async () => {
    const cwd = project({
      "wrangler.jsonc": wranglerJsonc,
      "migrations/0001.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY);",
      "src/db/schema/index.ts": "export * from './users';",
    });

    expect(await runMigrated(cwd)).toEqual({
      code: 1,
      output:
        "src/db/schema.ts would take over imports of the folder src/db/schema/ (an import of schema finds the file first), so it isn't written; choose another file with --out, such as --out src/db/arbor.ts\nWrote nothing to src/db/schema.ts",
    });
    expect(existsSync(join(cwd, "src/db/schema.ts"))).toBe(false);
    expect((await runMigrated(cwd, { out: "src/db/arbor.ts" })).code).toBe(0);
  });

  test("a file Arbor didn't write is never replaced", async () => {
    const drizzle = "export const users = sqliteTable('users', {});\n";
    const cwd = project({
      "wrangler.jsonc": wranglerJsonc,
      "migrations/0001.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY);",
      "src/db/schema.ts": drizzle,
    });

    expect(await runMigrated(cwd)).toEqual({
      code: 1,
      output:
        "src/db/schema.ts wasn't written by arbor schema (it has no \"Generated by\" header), so it's left as it is; choose another file with --out, such as --out src/db/arbor.ts\nKept src/db/schema.ts as it was",
    });
    expect(generatedSchema(cwd)).toBe(drizzle);
  });

  test("the base class is written once, then it's the app's: never overwritten", async () => {
    const cwd = project({
      "wrangler.jsonc": wranglerJsonc,
      "migrations/0001.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY);",
    });
    await runMigrated(cwd);
    writeFileSync(join(cwd, "src/models/application-record.ts"), "// edited\n");
    writeFileSync(join(cwd, "migrations/0002.sql"), "ALTER TABLE users ADD COLUMN name TEXT;");

    const { output } = await runMigrated(cwd);

    expect(output).toBe("Wrote src/db/schema.ts (1 table) from migrations/");
    expect(readFileSync(join(cwd, "src/models/application-record.ts"), "utf8")).toBe("// edited\n");
  });

  test("--out and --migrations choose other places", async () => {
    const cwd = project({
      "wrangler.jsonc": `{ "d1_databases": [{ "binding": "DB", "migrations_dir": "sql" }] }`,
      "sql/0001.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY);",
    });

    expect((await runMigrated(cwd, { out: "app/schema.ts", migrations: "sql" })).code).toBe(0);
    const schema = readFileSync(join(cwd, "app/schema.ts"), "utf8");
    expect(schema).toContain("from sql/");
    expect(schema).toContain("export const users");
    expect(readFileSync(join(cwd, "src/models/application-record.ts"), "utf8")).toContain(
      'import { schema } from "../../app/schema";',
    );
  });

  test("--check passes when current, ignores formatting, and fails when a migration changed it", async () => {
    const cwd = project({
      "wrangler.jsonc": wranglerJsonc,
      "migrations/0001.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY);",
    });
    await runMigrated(cwd);
    const path = join(cwd, "src/db/schema.ts");
    writeFileSync(path, readFileSync(path, "utf8").replaceAll("  ", "    ").replaceAll('"', "'"));

    const current = await runMigrated(cwd, { check: true });
    writeFileSync(join(cwd, "migrations/0002.sql"), "ALTER TABLE users ADD COLUMN name TEXT;");
    const stale = await runMigrated(cwd, { check: true });

    expect(current).toEqual({ code: 0, output: "src/db/schema.ts is up to date" });
    expect(stale.code).toBe(1);
    expect(stale.output).toBe("src/db/schema.ts is out of date: run `arbor schema`");
  });

  test("stopping --watch waits for the run in progress (#937)", async () => {
    const cwd = project({
      "wrangler.jsonc": wranglerJsonc,
      "migrations/0001.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY);",
    });
    await runMigrated(cwd);
    const output: string[] = [];

    const stop = await watchSchema({ cwd }, (line) => output.push(line));
    await stop();

    expect(output).toEqual(["src/db/schema.ts is up to date (1 table)"]);
  });

  test("--watch doesn't regenerate when a migration is added: arbor migrate does", async () => {
    const cwd = project({
      "wrangler.jsonc": wranglerJsonc,
      "migrations/0001.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY);",
    });
    await runMigrated(cwd);
    const before = generatedSchema(cwd);
    const output: string[] = [];
    const stop = await watchSchema({ cwd }, (line) => output.push(line));
    onTestFinished(stop);
    await expect.poll(() => output.length, watchPoll).toBeGreaterThan(0);

    writeMigration(cwd, "ALTER TABLE users ADD COLUMN name TEXT;");
    // oxlint-disable-next-line arbor/no-fixed-delay -- waits for a regeneration that must not happen
    await new Promise((resolve) => setTimeout(resolve, 500));
    await stop();

    // A run that saw the migration would refuse it as pending; macOS may report the project's
    // earlier writes late, so a run that finds the schema up to date can still come.
    expect(output.filter((line) => line !== "src/db/schema.ts is up to date (1 table)")).toEqual(
      [],
    );
    expect(generatedSchema(cwd)).toBe(before);
  }, 60_000);
});
