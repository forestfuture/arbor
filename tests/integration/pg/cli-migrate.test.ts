import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vite-plus/test";
import { runMigrate } from "../../../packages/arbor/cli/migrate/command.ts";
import { openPgSchema, type PgSchema } from "../../support/pg.ts";
import { writePgProject, type PgDatabases } from "../../support/pg-project.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();

const createUsers = {
  "migrations/20261108090503_create_users.sql":
    "CREATE TABLE users (id UUID PRIMARY KEY, email TEXT NOT NULL);",
  "migrations/20261108090504_add_name_to_users.sql": "ALTER TABLE users ADD COLUMN name TEXT;",
};

/** Runs `migrate` with these options, as from a pipe unless `typed`; its code and its output. */
async function migrated(cwd: string, options: object = {}, typed?: string) {
  const input = new PassThrough();
  const output = new PassThrough();
  let printed = "";
  output.on("data", (chunk: Buffer) => (printed += chunk.toString()));
  const lines: string[] = [];
  const io = { input, output, terminal: typed !== undefined };
  const running = runMigrate({ cwd, ...options }, (line) => lines.push(line), io);
  if (typed !== undefined) input.write(`${typed}\n`);
  const code = await running;
  return { code, printed, lines };
}

/** What `migrate` prints when it asks for a database's name. */
const prompt = "Type its name to continue";

/**
 * Runs `migrate --remote` on a terminal, typing each of `typed` once it asks for a name (and
 * ending the input when it asks for more); its code and its output.
 */
async function answering(cwd: string, typed: readonly string[]) {
  const input = new PassThrough();
  const output = new PassThrough();
  let printed = "";
  let asked = 0;
  output.on("data", (chunk: Buffer) => {
    printed += chunk.toString();
    for (; asked < printed.split(prompt).length - 1; asked++) {
      if (asked < typed.length) input.write(`${typed[asked]}\n`);
      else input.end();
    }
  });
  const lines: string[] = [];
  const io = { input, output, terminal: true };
  const code = await runMigrate({ cwd, remote: true }, (line) => lines.push(line), io);
  return { code, printed, lines };
}

// `arbor migrate` applies a Postgres database's pending migrations itself (#285).
describe("migrate, on Postgres", () => {
  let schema: PgSchema;
  beforeAll(async () => {
    schema = await openPgSchema([]);
  });
  afterAll(() => schema.dispose());
  afterEach(async () => {
    await schema.pool.query({ text: "DROP TABLE IF EXISTS users, posts, schema_migrations" });
  });

  /** A project whose one database is this schema, by url, with these migrations. */
  const project = (files: Record<string, string>, databases?: PgDatabases) =>
    writePgProject(scratch("pg-migrate-", true), databases ?? { DB: { url: schema.url } }, files);

  /** The versions the runner recorded, in order. */
  async function versions(): Promise<unknown[]> {
    const { rows } = await schema.pool.query({
      text: "SELECT version FROM schema_migrations ORDER BY version",
    });
    return rows.map((row) => row["version"]);
  }

  test("applies the pending migrations in order, records each one's version, then writes the schema", async () => {
    const cwd = project(createUsers);

    const { code, printed, lines } = await migrated(cwd);

    expect([code, printed]).toEqual([
      0,
      [
        "Local database DB (active_record_test on localhost)",
        "Applied 20261108090503_create_users.sql",
        "Applied 20261108090504_add_name_to_users.sql",
        "",
      ].join("\n"),
    ]);
    expect(await versions()).toEqual(["20261108090503", "20261108090504"]);
    const { rows } = await schema.pool.query({
      text: "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'users' ORDER BY ordinal_position",
    });
    expect(rows.map((row) => row["column_name"])).toEqual(["id", "email", "name"]);
    expect(lines).toEqual([
      "Wrote src/db/schema.ts (1 table) from migrations/",
      "Wrote src/models/application-record.ts",
    ]);
    expect(readFileSync(join(cwd, "src/db/schema.ts"), "utf8")).toContain(
      "// Latest migration: 20261108090504_add_name_to_users.sql\n",
    );
  });

  // A record of another tool's migrations written by hand, as before --mark-applied (#902).
  test("applies none of the migrations another tool applied, once their versions are recorded", async () => {
    const [create, addName] = Object.values(createUsers);
    const cwd = project({
      "migrations/0000_create_users.sql": create!,
      "migrations/0001_add_name_to_users.sql": addName!,
    });
    for (const text of [
      create!,
      addName!,
      "CREATE TABLE schema_migrations (version TEXT PRIMARY KEY)",
      "INSERT INTO schema_migrations (version) VALUES ('0'), ('1')",
    ]) {
      await schema.pool.query({ text });
    }

    const { code, printed } = await migrated(cwd);

    expect([code, printed]).toEqual([
      0,
      "Local database DB (active_record_test on localhost)\nNo migrations to apply\n",
    ]);
  });

  // For migrations another tool ran (#903).
  test("--mark-applied records each pending migration as applied without running it", async () => {
    const [create, addName] = Object.values(createUsers);
    const cwd = project({
      "migrations/0000_create_users.sql": create!,
      "migrations/0001_add_name_to_users.sql": addName!,
    });
    for (const text of [create!, addName!]) await schema.pool.query({ text });

    const marked = await migrated(cwd, { markApplied: true });
    const again = await migrated(cwd, { markApplied: true });

    const local = "Local database DB (active_record_test on localhost)";
    expect([marked.code, marked.printed]).toEqual([
      0,
      `${local}\nMarked 0000_create_users.sql as applied\nMarked 0001_add_name_to_users.sql as applied\n`,
    ]);
    expect(await versions()).toEqual(["0", "1"]);
    expect(marked.lines).toContain("Wrote src/db/schema.ts (1 table) from migrations/");
    expect(again.printed).toBe(`${local}\nNo migrations to mark\n`);
  });

  // For CI: a fresh database is migrated, and the committed schema checked against it.
  test("--check applies the migrations, then checks the schema instead of writing it", async () => {
    const cwd = project(createUsers);
    const missing = await migrated(cwd, { check: true });
    await schema.pool.query({ text: "DROP TABLE users, schema_migrations" });
    await migrated(cwd);
    await schema.pool.query({ text: "DROP TABLE users, schema_migrations" });

    const current = await migrated(cwd, { check: true });

    expect([missing.code, current.code]).toEqual([1, 0]);
    expect(missing.lines).toContain("src/db/schema.ts is out of date: run `arbor schema`");
    expect(existsSync(join(cwd, "src/models/application-record.ts"))).toBe(true);
    expect(await versions()).toHaveLength(2);
  });

  test("has nothing to do the second time, and applies only what's new after", async () => {
    const cwd = project(createUsers);
    await migrated(cwd);

    expect((await migrated(cwd)).printed).toBe(
      "Local database DB (active_record_test on localhost)\nNo migrations to apply\n",
    );
    writeFileSync(
      join(cwd, "migrations/20261108090505_create_posts.sql"),
      "CREATE TABLE posts (id UUID PRIMARY KEY);",
    );
    expect((await migrated(cwd)).printed).toContain("Applied 20261108090505_create_posts.sql\n");
    expect(await versions()).toHaveLength(3);
  });

  test("a migration that fails is rolled back, with its version, and the ones after it don't run", async () => {
    const cwd = project({
      "migrations/1_create_users.sql": "CREATE TABLE users (id UUID PRIMARY KEY);",
      "migrations/2_broken.sql":
        "CREATE TABLE posts (id UUID PRIMARY KEY); ALTER TABLE nowhere ADD x TEXT;",
      "migrations/3_later.sql": "ALTER TABLE users ADD COLUMN later TEXT;",
    });

    const { code, printed } = await migrated(cwd);

    expect(code).toBe(1);
    expect(printed).toBe(
      'Local database DB (active_record_test on localhost)\nApplied 1_create_users.sql\n2_broken.sql failed: relation "nowhere" does not exist\n',
    );
    expect(await versions()).toEqual(["1"]);
    const { rows } = await schema.pool.query({ text: "SELECT to_regclass('posts') AS posts" });
    expect(rows).toEqual([{ posts: null }]);
  });

  test("refuses while another migrate holds the database", async () => {
    const holder = await schema.pool.connect();
    const lock = "hashtext('arbor migrate ' || current_database() || '.' || current_schema())";
    await holder.query({ text: `SELECT pg_advisory_lock(${lock})` });
    try {
      const { code, printed } = await migrated(project(createUsers));

      expect([code, printed]).toEqual([
        1,
        "Local database DB (active_record_test on localhost)\nAnother migrate is running on this database; run it again once that one's done\n",
      ]);
    } finally {
      await holder.query({ text: `SELECT pg_advisory_unlock(${lock})` });
      holder.release();
    }
    expect((await migrated(project(createUsers))).code).toBe(0);
  });

  test("a migration whose file name has no version is refused before any runs", async () => {
    const { code, printed } = await migrated(
      project({ ...createUsers, "migrations/notes.sql": "SELECT 1;" }),
    );

    expect([code, printed]).toEqual([
      1,
      "notes.sql has no version: start its name with one, as the generators do (20261108090503_create_products.sql)\n",
    ]);
  });

  test("runs migrations in the order of their versions, as numbers", async () => {
    const { code, printed } = await migrated(
      project({
        "migrations/9_create_users.sql": "CREATE TABLE users (id UUID PRIMARY KEY);",
        "migrations/10_add_name.sql": "ALTER TABLE users ADD COLUMN name TEXT;",
      }),
    );

    expect([code, printed]).toEqual([
      0,
      "Local database DB (active_record_test on localhost)\nApplied 9_create_users.sql\nApplied 10_add_name.sql\n",
    ]);
    expect(await versions()).toEqual(["10", "9"]);
  });

  test("versions are numbers, so 1 and 01 are the same one", async () => {
    const { code, printed } = await migrated(
      project({ "migrations/1_a.sql": "SELECT 1;", "migrations/01_b.sql": "SELECT 1;" }),
    );

    expect([code, printed]).toEqual([
      1,
      "01_b.sql and 1_a.sql have the same version, 1; give one a version of its own\n",
    ]);
  });

  test("two files with one version are refused before any runs", async () => {
    const { code, printed } = await migrated(
      project({ ...createUsers, "migrations/20261108090503_create_posts.sql": "SELECT 1;" }),
    );

    expect([code, printed]).toEqual([
      1,
      "20261108090503_create_posts.sql and 20261108090503_create_users.sql have the same version, 20261108090503; give one a version of its own\n",
    ]);
  });

  test("a schema_migrations it can't read is a message, not a crash", async () => {
    await schema.pool.query({
      text: "CREATE VIEW schema_migrations AS SELECT (1 / 0)::text AS version",
    });
    try {
      const { code, printed } = await migrated(project(createUsers));

      expect([code, printed]).toEqual([
        1,
        "Local database DB (active_record_test on localhost)\nCouldn't read schema_migrations: division by zero\n",
      ]);
    } finally {
      await schema.pool.query({ text: "DROP VIEW schema_migrations" });
    }
  });

  // A record of another shape, such as Wrangler's renamed with migrations_table, isn't one (#691).
  test("refuses a schema_migrations without a version column, applying nothing", async () => {
    await schema.pool.query({
      text: "CREATE TABLE schema_migrations (id INTEGER PRIMARY KEY, name TEXT, applied_at TIMESTAMP)",
    });

    const { code, printed } = await migrated(project(createUsers));

    expect([code, printed]).toEqual([
      1,
      "Local database DB (active_record_test on localhost)\nschema_migrations has no version column, so it isn't the record `arbor migrate` keeps of the migrations it applied; rename it, then run `arbor migrate` again\n",
    ]);
    expect(await schema.pool.query({ text: "SELECT to_regclass('users') AS users" })).toMatchObject(
      { rows: [{ users: null }] },
    );
  });

  test("a url pg can't read is a message, without the url", async () => {
    const url = "postgres://app:s3cret@db.example.com/%E0%A4%A";

    const { code, printed } = await migrated(project(createUsers, { DB: { url } }));

    expect(code).toBe(1);
    expect(printed).toMatch(/\nCouldn't connect to its server: URI malformed\n$/);
    expect(printed).not.toContain("s3cret");
  });

  test("a migration with its own COMMIT is refused before any runs", async () => {
    const { code, printed } = await migrated(
      project({
        ...createUsers,
        "migrations/20261108090505_backfill.sql": "BEGIN; SELECT 1; COMMIT;",
      }),
    );

    expect([code, printed]).toEqual([
      1,
      "20261108090505_backfill.sql has its own BEGIN; leave out BEGIN, COMMIT and ROLLBACK, since migrate runs each migration in a transaction of its own\n",
    ]);
    expect(await schema.pool.query({ text: "SELECT to_regclass('users') AS users" })).toMatchObject(
      {
        rows: [{ users: null }],
      },
    );
  });

  test("without a url, says to set one", async () => {
    const { code, printed } = await migrated(project(createUsers, { DB: {} }));

    expect([code, printed]).toEqual([
      1,
      "DB has no url in arbor.jsonc, which migrate needs for the local database\n",
    ]);
  });

  describe("--remote", () => {
    afterEach(() => void vi.unstubAllEnvs());

    /** A project whose real database is this schema, named by an environment variable. */
    function remoteProject(): string {
      vi.stubEnv("PRODUCTION_DATABASE_URL", schema.url);
      return project(createUsers, { DB: { remoteUrl: "${PRODUCTION_DATABASE_URL}" } });
    }

    test("asks for the database's name first, and migrates once it's typed", async () => {
      const cwd = remoteProject();

      const refused = await migrated(cwd, { remote: true }, "nope");
      expect(refused.printed).toContain("Remote database DB (active_record_test on localhost)");
      expect([refused.code, refused.lines]).toEqual([1, ["Not migrated."]]);

      const { code, printed } = await migrated(cwd, { remote: true }, "active_record_test");
      expect([code, printed]).toEqual([
        0,
        expect.stringContaining("Applied 20261108090504_add_name_to_users.sql\n"),
      ]);
    });

    test("--mark-applied asks first, saying it records them without running them (#903)", async () => {
      const cwd = remoteProject();
      for (const text of Object.values(createUsers)) await schema.pool.query({ text });

      const refused = await migrated(cwd, { remote: true, markApplied: true }, "nope");
      const { code, printed } = await migrated(
        cwd,
        { remote: true, markApplied: true },
        "active_record_test",
      );

      expect(refused.printed).toContain(
        "Its pending migrations are recorded as applied, without running them.",
      );
      expect([refused.code, refused.lines]).toEqual([1, ["Not marked."]]);
      expect([code, printed]).toEqual([
        0,
        expect.stringContaining("Marked 20261108090504_add_name_to_users.sql as applied\n"),
      ]);
      expect(await versions()).toEqual(["20261108090503", "20261108090504"]);
    });

    test("--yes migrates without asking, writes no schema, and never prints the password", async () => {
      const cwd = remoteProject();

      const { code, printed, lines } = await migrated(cwd, { remote: true, yes: true });

      expect([code, lines]).toEqual([0, []]);
      expect(existsSync(join(cwd, "src/db/schema.ts"))).toBe(false);
      expect(printed).not.toContain(new URL(schema.url).password || "no password here");
    });

    describe("with several databases", () => {
      let logs: PgSchema;
      beforeAll(async () => {
        logs = await openPgSchema([]);
      });
      afterAll(() => logs.dispose());
      afterEach(async () => {
        await logs.pool.query({ text: "DROP TABLE IF EXISTS entries, schema_migrations" });
      });

      /** DB, this schema, then LOGS, another, each a real database named by a variable. */
      function twoRemotes(): string {
        vi.stubEnv("PRODUCTION_DATABASE_URL", schema.url);
        vi.stubEnv("LOGS_DATABASE_URL", logs.url);
        const files = {
          ...createUsers,
          "logs/1_create_entries.sql": "CREATE TABLE entries (id INT);",
        };
        return project(files, {
          DB: { remoteUrl: "${PRODUCTION_DATABASE_URL}" },
          LOGS: { remoteUrl: "${LOGS_DATABASE_URL}", migrationsDir: "logs" },
        });
      }

      /** Whether `table` is in this schema. */
      async function has(on: PgSchema, table: string): Promise<boolean> {
        const { rows } = await on.pool.query({
          text: "SELECT to_regclass($1) IS NOT NULL AS found",
          values: [table],
        });
        return rows[0]!["found"] as boolean;
      }

      test("asks for each one's name before migrating any, and a wrong one migrates none", async () => {
        const { code, printed, lines } = await answering(twoRemotes(), [
          "active_record_test",
          "nope",
        ]);

        expect(printed).toContain("Remote database DB (active_record_test on localhost)");
        expect(printed).toContain("Remote database LOGS (active_record_test on localhost)");
        expect([code, lines]).toEqual([1, ["Not migrated."]]);
        expect([await has(schema, "users"), await has(logs, "entries")]).toEqual([false, false]);
      });

      test("migrates each one once every name is typed", async () => {
        const typed = ["active_record_test", "active_record_test"];
        const { code, printed } = await answering(twoRemotes(), typed);

        expect(code).toBe(0);
        expect(printed).toContain("Applied 1_create_entries.sql\n");
        expect([await has(schema, "users"), await has(logs, "entries")]).toEqual([true, true]);
      });
    });

    test("a database with no remoteUrl is refused, before asking", async () => {
      const { code, lines } = await migrated(project(createUsers), { remote: true });

      expect([code, lines]).toEqual([
        1,
        ["DB has no remoteUrl in arbor.jsonc, which --remote needs"],
      ]);
    });
  });
});
