// `npx auth generate` on Arbor (#749): the /better-auth adapter's `createSchema`, called as Better Auth's command calls it, writing a migration of what a project's migrated local D1 lacks.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { BetterAuthOptions, BetterAuthPlugin } from "better-auth";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { Model, type EpochStorage } from "@forestfuture/arbor";
import { arborAdapter } from "@forestfuture/arbor/better-auth";
import { d1 } from "@forestfuture/arbor/d1";
import { openLocalBinding } from "../../../packages/arbor/cli/adapters/d1/binding.ts";
import { d1Config } from "../../support/d1-config.ts";
import type { TestDatabase } from "../../support/d1.ts";
import { migrateLocalD1 } from "../../support/local-d1.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();
afterEach(() => vi.restoreAllMocks());

/** A project with these files, in a throwaway folder. */
function project(files: Record<string, string>): string {
  const cwd = scratch("better-auth-generate-");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  return cwd;
}

/** What `createSchema` gives for `options`, run in `cwd` as `npx auth generate` runs it there. */
async function generate(
  cwd: string,
  options: BetterAuthOptions = {},
  {
    models = {},
    file,
    datetimeStorage,
  }: { models?: Record<string, typeof Model>; file?: string; datetimeStorage?: EpochStorage } = {},
) {
  vi.spyOn(process, "cwd").mockReturnValue(cwd);
  return arborAdapter({ models, ...(datetimeStorage !== undefined && { datetimeStorage }) })(
    options,
  ).createSchema!(options, file);
}

/** The migration the guide shows for Better Auth's tables on D1. */
const guideMigration = readFileSync(
  new URL(
    "../../../site/snippets/pages/better-auth/migrations/0001_create_better_auth.sql",
    import.meta.url,
  ),
  "utf8",
);

/** A project with a D1 bound as DB, its local copy migrated with the migrations given, by file name. */
async function migratedProject(migrations: Record<string, string> = {}): Promise<string> {
  const files = Object.entries(migrations).map(([name, sql]) => [`migrations/${name}`, sql]);
  const cwd = project({
    "arbor.jsonc": d1Config("DB"),
    "wrangler.jsonc": JSON.stringify({ d1_databases: [d1s.DB] }),
    ...Object.fromEntries(files),
  });
  mkdirSync(join(cwd, "migrations"), { recursive: true });
  await migrateLocalD1(cwd);
  return cwd;
}

/** Writes the migration where `createSchema` says, as Better Auth's command does, then applies it. */
async function apply(cwd: string, { code, path }: { code: string; path: string }): Promise<void> {
  writeFileSync(join(cwd, path), code);
  await migrateLocalD1(cwd);
}

/** Each D1 the test projects bind, as their Wrangler configs declare it. */
const d1s = {
  DB: { binding: "DB", database_name: "app", database_id: "local-app" },
  AUTH: {
    binding: "AUTH",
    database_name: "auth",
    database_id: "local-auth",
    migrations_dir: "auth-migrations",
  },
};

/** The rows a statement on the project's local D1 bound as `binding` gives. */
async function query(
  cwd: string,
  sql: string,
  binding: keyof typeof d1s = "DB",
): Promise<Record<string, unknown>[]> {
  const chosen = {
    binding,
    entry: d1s[binding],
    configFile: join(cwd, "wrangler.jsonc"),
    migrationsDir: join(cwd, "migrations"),
    migrationsTable: "d1_migrations",
  };
  const opened = await openLocalBinding(cwd, chosen);
  if (typeof opened === "string") throw new Error(opened);
  try {
    return (await (opened.binding as TestDatabase).prepare(sql).all()).results;
  } finally {
    await opened.dispose();
  }
}

/** What `createSchema` prints while it runs. */
function printed(): string[] {
  const lines: string[] = [];
  vi.spyOn(console, "log").mockImplementation((line: string) => void lines.push(line));
  return lines;
}

describe("createSchema's migration", () => {
  test("creates Better Auth's tables in a migration of their own, then has nothing more to write", async () => {
    const cwd = await migratedProject();
    const lines = printed();

    const created = await generate(cwd);

    expect(created.code).toBe(guideMigration);
    expect(created.path).toMatch(/^migrations\/\d{14}_better_auth\.sql$/);
    expect(lines).toEqual(["Run `arbor migrate`"]);
    await apply(cwd, created);
    expect((await generate(cwd)).code).toBe("");
  });
});

describe("createSchema in a database whose datetimes are Unix times (#915)", () => {
  /** A project like `migratedProject`'s, its entry in arbor.jsonc keeping datetimes as milliseconds. */
  async function unixTimeProject(migrations: Record<string, string> = {}): Promise<string> {
    const cwd = await migratedProject(migrations);
    const databases = { DB: { adapter: "d1", datetimeStorage: "unixMilliseconds" } };
    writeFileSync(join(cwd, "arbor.jsonc"), JSON.stringify({ databases }));
    return cwd;
  }
  const datetimeStorage = "unixMilliseconds";

  test("creates Better Auth's datetimes as INTEGER columns, then has nothing more to write", async () => {
    const cwd = await unixTimeProject();
    printed();

    const created = await generate(cwd, {}, { datetimeStorage });

    expect(created.code).toBe(guideMigration.replaceAll(" DATETIME", " INTEGER"));
    await apply(cwd, created);
    expect((await generate(cwd, {}, { datetimeStorage })).code).toBe("");
  });

  test("takes an INTEGER …_at column for a datetime, so it adds nothing and notes nothing", async () => {
    const integers = guideMigration.replaceAll(" DATETIME", " INTEGER");
    const cwd = await unixTimeProject({ "0001_create_better_auth.sql": integers });
    const lines = printed();

    const created = await generate(cwd, {}, { datetimeStorage });

    expect(created.code).toBe("");
    expect(lines).toEqual([]);
  });

  test("refuses an adapter that keeps datetimes another way, saying what to set", async () => {
    const cwd = await unixTimeProject();
    printed();

    await expect(generate(cwd)).rejects.toThrow(
      new Error(
        'arbor.jsonc keeps DB\'s datetimes as unixMilliseconds, but arborAdapter keeps them as ISO text; pass it datetimeStorage: "unixMilliseconds"',
      ),
    );
    await expect(generate(cwd, {}, { datetimeStorage: "unixSeconds" })).rejects.toThrow(
      "but arborAdapter keeps them as unixSeconds;",
    );
  });

  test("refuses an adapter keeping Unix times in a database arbor.jsonc keeps as ISO text", async () => {
    const cwd = await migratedProject();
    printed();

    await expect(generate(cwd, {}, { datetimeStorage })).rejects.toThrow(
      new Error(
        'arbor.jsonc keeps DB\'s datetimes as ISO text, but arborAdapter keeps them as unixMilliseconds; set "datetimeStorage": "unixMilliseconds" in DB\'s entry',
      ),
    );
  });
});

describe("createSchema's columns for a table the database has", () => {
  const options = {
    user: {
      additionalFields: {
        plan: { type: "string", required: true, defaultValue: "free" },
        nickname: { type: "string", required: true },
        bio: { type: "string", required: false },
      },
    },
  } satisfies BetterAuthOptions;

  test("are added: an optional field's can be null, and a required one takes its static default", async () => {
    const cwd = await migratedProject({ "0001_create_better_auth.sql": guideMigration });
    await query(cwd, "INSERT INTO users VALUES ('u1', 'Jane', 'jane@example.com', 0, NULL, 0, 0)");
    printed();

    await apply(cwd, await generate(cwd, options));

    expect(await query(cwd, "SELECT plan, bio FROM users")).toEqual([{ plan: "free", bio: null }]);
  });

  test("of a required field without a static default can be null, which a note says", async () => {
    const cwd = await migratedProject({ "0001_create_better_auth.sql": guideMigration });
    const lines = printed();

    await apply(cwd, await generate(cwd, options));

    await query(
      cwd,
      "INSERT INTO users (id, name, email, email_verified, created_at, updated_at) VALUES ('u1', 'Jane', 'jane@example.com', 0, 0, 0)",
    );
    expect(await query(cwd, "SELECT nickname FROM users")).toEqual([{ nickname: null }]);
    expect(lines).toEqual([
      "Note: users.nickname can be null, since rows already in users have no value for it, though Better Auth requires one",
      "Run `arbor migrate`",
    ]);
  });
});

/** A plugin with a table of its own, which has an index on two columns. */
const memberships = {
  id: "memberships",
  schema: {
    membership: {
      fields: {
        teamId: { type: "string", required: true },
        userId: { type: "string", required: true, references: { model: "user", field: "id" } },
      },
      indexes: [{ fields: ["teamId", "userId"], unique: true }],
    },
  },
} satisfies BetterAuthPlugin;

describe("createSchema's indexes for a table the database has", () => {
  test("are added where the table has no index on the same columns, compound ones included", async () => {
    const cwd = await migratedProject({ "0001_create_better_auth.sql": guideMigration });
    printed();
    const options = { plugins: [memberships] } satisfies BetterAuthOptions;
    await apply(cwd, await generate(cwd, options));
    writeFileSync(
      join(cwd, "migrations/0002_drop_indexes.sql"),
      "DROP INDEX index_sessions_on_user_id;\nDROP INDEX index_memberships_on_team_id_and_user_id;\n",
    );
    await migrateLocalD1(cwd);

    await apply(cwd, await generate(cwd, options));

    const indexes = "SELECT name, \"unique\" FROM pragma_index_list(?) WHERE origin = 'c'";
    expect(await query(cwd, indexes.replace("?", "'sessions'"))).toContainEqual({
      name: "index_sessions_on_user_id",
      unique: 0,
    });
    expect(await query(cwd, indexes.replace("?", "'memberships'"))).toEqual([
      { name: "index_memberships_on_team_id_and_user_id", unique: 1 },
    ]);
  });

  test("aren't added where an index on the same columns is there, whatever its name", async () => {
    const renamed = guideMigration.replace("index_sessions_on_user_id", "sessions_user");
    const cwd = await migratedProject({ "0001_create_better_auth.sql": renamed });
    printed();

    expect((await generate(cwd)).code).toBe("");
  });
});

describe("createSchema's notes on columns that don't fit", () => {
  test("say which column's type isn't one Better Auth's field needs, which is left as it is", async () => {
    const cwd = await migratedProject({
      "0001_create_better_auth.sql": guideMigration,
      "0002_add_age_to_users.sql": "ALTER TABLE users ADD COLUMN age TEXT;",
    });
    const lines = printed();
    const options = {
      user: { additionalFields: { age: { type: "number", required: false } } },
    } satisfies BetterAuthOptions;

    expect((await generate(cwd, options)).code).toBe("");
    expect(lines).toEqual([
      "Note: users.age is string, where Better Auth needs integer, real or decimal; change it in a migration of your own",
    ]);
  });

  test("say when a table's key can't hold Better Auth's IDs", async () => {
    const cwd = await migratedProject({
      "0001_create_users.sql": guideMigration.replace(
        "id TEXT PRIMARY KEY NOT NULL",
        "id INTEGER PRIMARY KEY",
      ),
    });
    const lines = printed();

    expect((await generate(cwd)).code).toBe("");
    expect(lines).toEqual([
      "Note: users.id is integer, where Better Auth needs string; change it in a migration of your own",
    ]);
  });
});

/** The app's base class for the database bound as AUTH, holding its generated schema. */
abstract class AuthRecord extends Model {
  static override schema = {
    adapter: d1({ binding: "AUTH" }),
    tables: {
      users: {
        attributes: {
          id: { type: "string", null: false, generateId: true },
          name: { type: "string", null: false },
          email: { type: "string", null: false },
          emailVerified: { type: "boolean", null: false },
          image: "string",
          createdAt: { type: "datetime", null: false },
          updatedAt: { type: "datetime", null: false },
        },
        primaryKey: "id",
      },
    },
  } as const;
}

/** A user, on the database bound as AUTH. */
class Member extends AuthRecord {
  static override table = "users";
}

/**
 * A project with two D1s, DB and then AUTH, each with its own migrations folder, both migrated:
 * AUTH with the migrations given, by file name.
 */
async function twoDatabases(authMigrations: Record<string, string> = {}): Promise<string> {
  const files = Object.entries(authMigrations).map(([name, sql]) => [
    `auth-migrations/${name}`,
    sql,
  ]);
  const cwd = project({
    "arbor.jsonc": d1Config("DB", "AUTH"),
    "wrangler.jsonc": JSON.stringify({ d1_databases: [d1s.DB, d1s.AUTH] }),
    ...Object.fromEntries(files),
  });
  mkdirSync(join(cwd, "migrations"));
  mkdirSync(join(cwd, "auth-migrations"), { recursive: true });
  await migrateLocalD1(cwd);
  return cwd;
}

describe("the database createSchema compares with", () => {
  test("is the one the mapped Models' base class binds", async () => {
    const cwd = await twoDatabases();
    printed();

    const created = await generate(cwd, {}, { models: { user: Member } });

    expect(created.path).toMatch(/^auth-migrations\/\d{14}_better_auth\.sql$/);
  });

  test("is arbor.jsonc's first without mapped Models", async () => {
    const cwd = await twoDatabases();
    printed();

    const created = await generate(cwd);

    expect(created.path).toMatch(/^migrations\/\d{14}_better_auth\.sql$/);
  });

  test("is read as arbor reads it, noting each database arbor.jsonc doesn't name", async () => {
    const cwd = project({
      "arbor.jsonc": d1Config("DB"),
      "wrangler.jsonc": JSON.stringify({ d1_databases: [d1s.DB, d1s.AUTH] }),
    });
    mkdirSync(join(cwd, "migrations"));
    await migrateLocalD1(cwd);
    const lines = printed();

    await generate(cwd);

    expect(lines[0]).toBe(
      "Note: wrangler.jsonc has the D1 database AUTH, which arbor.jsonc doesn't name; run `npx arbor init` to add it",
    );
  });
});

describe("createSchema with the app's Models", () => {
  test("names a new field's column as Arbor names one, before the Model has an attribute for it", async () => {
    const cwd = await twoDatabases({ "0001_create_better_auth.sql": guideMigration });
    printed();
    const options = {
      user: { additionalFields: { displayName: { type: "string", required: false } } },
    } satisfies BetterAuthOptions;

    await apply(cwd, await generate(cwd, options, { models: { user: Member } }));

    expect(await query(cwd, "SELECT display_name FROM users", "AUTH")).toEqual([]);
  });
});

describe("createSchema", () => {
  test("refuses a project without arbor.jsonc, as arbor does", async () => {
    const cwd = project({ "package.json": "{}" });

    await expect(generate(cwd)).rejects.toThrow(
      "No arbor.jsonc here, which names the project's databases and their adapter: run `npx arbor init` to write one",
    );
  });

  test("refuses --output, naming the migrations folder the migration goes in", async () => {
    const cwd = await twoDatabases();

    await expect(
      generate(cwd, {}, { models: { user: Member }, file: "auth-schema.sql" }),
    ).rejects.toThrow(
      "npx auth generate writes the migration to auth-migrations/, so it takes no --output; run it without --output auth-schema.sql",
    );
  });

  test("refuses a migrations_pattern the migration's file wouldn't match, as arbor g does", async () => {
    const pattern = "migrations/*/migration.sql";
    const cwd = project({
      "arbor.jsonc": d1Config("DB"),
      "wrangler.jsonc": JSON.stringify({
        d1_databases: [{ ...d1s.DB, migrations_pattern: pattern }],
      }),
    });
    mkdirSync(join(cwd, "migrations"));
    await migrateLocalD1(cwd);

    await expect(generate(cwd)).rejects.toThrow(
      /^migrations\/\d{14}_better_auth\.sql wouldn't match migrations_pattern \(migrations\/\*\/migration\.sql\) in wrangler\.jsonc/,
    );
  });

  test("refuses a database that hasn't been migrated, as arbor schema does", async () => {
    const cwd = project({
      "arbor.jsonc": d1Config("DB"),
      "wrangler.jsonc": JSON.stringify({ d1_databases: [{ binding: "DB" }] }),
      "migrations/0001_create_posts.sql": "CREATE TABLE posts (id INTEGER PRIMARY KEY);",
    });

    await expect(generate(cwd)).rejects.toThrow(
      "DB has no local database in .wrangler/state: run `arbor migrate` first",
    );
  });

  test("refuses while migrations are pending, as arbor schema does", async () => {
    const cwd = await migratedProject();
    writeFileSync(
      join(cwd, "migrations/0001_create_posts.sql"),
      "CREATE TABLE posts (id INTEGER PRIMARY KEY);",
    );

    await expect(generate(cwd)).rejects.toThrow(
      "DB has pending migrations: 0001_create_posts.sql. Run `arbor migrate` first",
    );
  });

  test("refuses a binding arbor.jsonc doesn't name, after noting the database it leaves out", async () => {
    const cwd = project({
      "arbor.jsonc": d1Config("DB"),
      "wrangler.jsonc": JSON.stringify({ d1_databases: [d1s.DB, d1s.AUTH] }),
    });
    mkdirSync(join(cwd, "migrations"));
    await migrateLocalD1(cwd);
    const lines = printed();

    await expect(generate(cwd, {}, { models: { user: Member } })).rejects.toThrow(/AUTH/);
    expect(lines).toEqual([
      "Note: wrangler.jsonc has the D1 database AUTH, which arbor.jsonc doesn't name; run `npx arbor init` to add it",
    ]);
  });

  test("refuses an adapter arbor can't load, as arbor does", async () => {
    const cwd = project({
      "arbor.jsonc": JSON.stringify({ databases: { DB: { adapter: "oracle" } } }),
    });

    await expect(generate(cwd)).rejects.toThrow('databases.DB has the adapter "oracle"');
  });

  test("refuses a database without a migrations folder, as arbor schema does", async () => {
    const cwd = project({
      "arbor.jsonc": d1Config("DB"),
      "wrangler.jsonc": JSON.stringify({ d1_databases: [{ binding: "DB" }] }),
    });

    await expect(generate(cwd)).rejects.toThrow("No migrations folder at migrations/");
  });
});
