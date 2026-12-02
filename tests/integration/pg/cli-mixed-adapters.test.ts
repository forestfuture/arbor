import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, test } from "vite-plus/test";
import { runConsole } from "../../../packages/arbor/cli/console/command.ts";
import { runMigrate } from "../../../packages/arbor/cli/migrate/command.ts";
import { runSchema } from "../../../packages/arbor/cli/schema/command.ts";
import { capturedStreams } from "../../support/console.ts";
import { migrateLocalD1 } from "../../support/local-d1.ts";
import { pgSchemas, writePgProject } from "../../support/pg-project.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();
const schemas = pgSchemas();

/**
 * A project with a D1 database, `DB`, reading `migrations/`, and a Postgres one, `HYPERDRIVE`, on
 * a schema of its own reading `pg-migrations/`, each migrated locally.
 */
async function migratedProject(): Promise<string> {
  const { url } = await schemas();
  const cwd = writePgProject(
    scratch("mixed-"),
    { DB: { adapter: "d1" }, HYPERDRIVE: { url, migrationsDir: "pg-migrations" } },
    {
      "wrangler.jsonc": JSON.stringify({ d1_databases: [{ binding: "DB", database_id: "x" }] }),
      "migrations/0001_posts.sql": "CREATE TABLE posts (id INTEGER PRIMARY KEY, title TEXT);",
      "pg-migrations/1_users.sql": "CREATE TABLE users (id UUID PRIMARY KEY, admin BOOLEAN);",
    },
  );
  await migrateLocalD1(cwd);
  const io = { input: new PassThrough(), output: new PassThrough(), terminal: false };
  const code = await runMigrate({ cwd, database: "HYPERDRIVE" }, () => {}, io);
  if (code !== 0) throw new Error(`migrate --database HYPERDRIVE exited ${code}`);
  // Migrating wrote HYPERDRIVE's schema; each test starts with none.
  rmSync(join(cwd, "src"), { recursive: true });
  return cwd;
}

/** Runs `arbor schema` in the project: its code, and what it printed. */
async function schema(cwd: string, check = false) {
  const lines: string[] = [];
  const code = await runSchema({ cwd, check }, (line) => lines.push(line));
  return { code, output: lines.join("\n") };
}

const read = (cwd: string, path: string) => readFileSync(join(cwd, path), "utf8");

/** A migrated project whose schemas were generated with a Model on each database's base class. */
async function withModels(): Promise<string> {
  const cwd = await migratedProject();
  await schema(cwd);
  writeFileSync(
    join(cwd, "src/models/post.ts"),
    'import { DbRecord } from "./db-record";\nexport class Post extends DbRecord {}\n',
  );
  writeFileSync(
    join(cwd, "src/models/user.ts"),
    'import { HyperdriveRecord } from "./hyperdrive-record";\nexport class User extends HyperdriveRecord {}\n',
  );
  await schema(cwd);
  return cwd;
}

// One project, databases on different adapters: each read by its own adapter's plugin (#305).
// The parts that need no Postgres server are in tests/integration/d1/cli-mixed-adapters.test.ts.
describe("a project whose databases use different adapters", { timeout: 120_000 }, () => {
  test("schema writes each database's schema through its own adapter", async () => {
    const cwd = await migratedProject();

    const { code, output } = await schema(cwd);

    expect([code, output]).toEqual([
      0,
      [
        "Wrote src/db/DB.ts (1 table) from migrations/",
        "Wrote src/models/db-record.ts",
        "Wrote src/db/HYPERDRIVE.ts (1 table) from pg-migrations/",
        "Wrote src/models/hyperdrive-record.ts",
      ].join("\n"),
    ]);
    const d1 = read(cwd, "src/db/DB.ts");
    expect(d1).toContain('import { d1 } from "@forestfuture/arbor/d1";');
    expect(d1).toContain('adapter: d1({ binding: "DB" }),');
    expect(d1).toContain("posts");
    const pg = read(cwd, "src/db/HYPERDRIVE.ts");
    expect(pg).toContain('import { postgresql } from "@forestfuture/arbor/postgresql";');
    expect(pg).toContain('adapter: postgresql({ binding: "HYPERDRIVE" }),');
    expect(pg).toContain("users");
  });

  test("schema lists each database's Models in its own schema", async () => {
    const cwd = await withModels();

    expect(read(cwd, "src/db/DB.ts")).toContain('  models: { Post: "posts" },');
    expect(read(cwd, "src/db/HYPERDRIVE.ts")).toContain('  models: { User: "users" },');
  });

  test("schema --check finds each database's schema up to date", async () => {
    const cwd = await withModels();

    expect(await schema(cwd, true)).toEqual({
      code: 0,
      output: "src/db/DB.ts is up to date\nsrc/db/HYPERDRIVE.ts is up to date",
    });
  });

  test("console --database DB opens the local D1 database, with every Model", async () => {
    const cwd = await withModels();
    const streams = capturedStreams();

    const opened = await runConsole(
      { cwd, database: "DB", eval: "await Post.count()" },
      () => {},
      streams,
    );

    expect([opened, streams.seen.stdout]).toEqual([0, "0\n"]);
    expect(streams.seen.stderr).toBe("Local database DB (.wrangler/state)\nModels: Post, User\n");
  });

  test("console without --database opens the first database", async () => {
    const cwd = await withModels();
    const streams = capturedStreams();

    const opened = await runConsole({ cwd, eval: "await Post.count()" }, () => {}, streams);

    expect([opened, streams.seen.stdout]).toEqual([0, "0\n"]);
    expect(streams.seen.stderr).toContain("Local database DB (.wrangler/state)\n");
  });
});
