// `npx auth generate` on Arbor (#749): the /better-auth adapter's `createSchema`, called as Better Auth's command calls it, writing a migration of what a project's migrated local D1 lacks.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { BetterAuthOptions } from "better-auth";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { Model } from "@forestfuture/arbor";
import { arborAdapter } from "@forestfuture/arbor/better-auth";
import { d1 } from "@forestfuture/arbor/d1";
import { d1Config } from "../../support/d1-config.ts";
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
  { models = {}, file }: { models?: Record<string, typeof Model>; file?: string } = {},
) {
  vi.spyOn(process, "cwd").mockReturnValue(cwd);
  return arborAdapter({ models })(options).createSchema!(options, file);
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
    "wrangler.jsonc": JSON.stringify({
      d1_databases: [{ binding: "DB", database_name: "app", database_id: "local-app" }],
    }),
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

/** A project with two D1s, DB and then AUTH, each with its own migrations folder, both migrated. */
async function twoDatabases(): Promise<string> {
  const cwd = project({
    "arbor.jsonc": d1Config("DB", "AUTH"),
    "wrangler.jsonc": JSON.stringify({
      d1_databases: [
        { binding: "DB", database_name: "app", database_id: "local-app" },
        {
          binding: "AUTH",
          database_name: "auth",
          database_id: "local-auth",
          migrations_dir: "auth-migrations",
        },
      ],
    }),
  });
  mkdirSync(join(cwd, "migrations"));
  mkdirSync(join(cwd, "auth-migrations"));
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
});

describe("createSchema's refusals", () => {
  test("without arbor.jsonc, it refuses as arbor does", async () => {
    const cwd = project({ "package.json": "{}" });

    await expect(generate(cwd)).rejects.toThrow(
      "No arbor.jsonc here, which names the project's databases and their adapter: run `npx arbor init` to write one",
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

  test("with an adapter arbor can't load, it refuses as arbor does", async () => {
    const cwd = project({
      "arbor.jsonc": JSON.stringify({ databases: { DB: { adapter: "oracle" } } }),
    });

    await expect(generate(cwd)).rejects.toThrow('databases.DB has the adapter "oracle"');
  });

  test("with a database arbor.jsonc names, it reads that project", async () => {
    const cwd = project({
      "arbor.jsonc": d1Config("DB"),
      "wrangler.jsonc": JSON.stringify({ d1_databases: [{ binding: "DB" }] }),
    });

    await expect(generate(cwd)).rejects.toThrow("No migrations folder at migrations/");
  });
});
