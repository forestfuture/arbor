import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterAll, beforeAll, describe, expect, onTestFinished, test, vi } from "vite-plus/test";
import { libraryPaths } from "../../support/library-paths.ts";
import { openPgDatabase, type PgDatabase } from "../../support/pg.ts";
import { writePgProject } from "../../support/pg-project.ts";
import { scratchDirs } from "../../support/scratch.ts";
import { command, serve, type Served } from "../../support/worker-app.ts";
import { runWrangler } from "../../support/wrangler.ts";

/** A package entry at its source in this repo, as a tsconfig `paths` entry. */
const sourcePaths = (path: string) => [
  new URL(`../../../packages/${path}`, import.meta.url).pathname,
];
const app = new URL("../../../site/snippets/getting-started/", import.meta.url).pathname;
// The files the guide writes for Postgres.
const move = new URL("../../../site/snippets/move-to-postgres/", import.meta.url).pathname;
/** The local database the guide's files name, which the test's own database stands in for. */
const guideUrl = "postgres://user:password@localhost:5432/my_app";

/** This repo's installed commands, such as wrangler, as an app's are on its scripts' PATH. */
const bin = new URL("../../../node_modules/.bin", import.meta.url).pathname;

// In the repo, so the app finds this repo's Wrangler, as an app finds its own.
const scratch = scratchDirs();

/** The app's package.json: the library, and these drivers, as its dependencies (#301). */
function packageJson(cwd: string, drivers: string[]): void {
  const dependencies = Object.fromEntries(
    ["@forestfuture/arbor", ...drivers].map((name) => [name, "*"]),
  );
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ dependencies }, null, 2));
}

/**
 * A copy of the Getting started app. Its tsconfig finds the library's entries at their source in
 * this repo, as an app's node_modules would once it's installed; package.json says what is.
 */
function copyOfTheApp(): string {
  const cwd = scratch("move-");
  cpSync(app, cwd, { recursive: true });
  packageJson(cwd, []);
  const paths = {
    ...libraryPaths,
    "@forestfuture/arbor/postgresql": sourcePaths("arbor/src/adapters/postgresql/index.ts"),
  };
  writeFileSync(join(cwd, "tsconfig.json"), JSON.stringify({ compilerOptions: { paths } }));
  return cwd;
}

/**
 * The app in `cwd`, served until the current test ends, so nothing holds its local D1 when a later
 * test runs Wrangler on it. workerd closes a D1 that's been idle for 10 seconds, which locks its file
 * for a moment, and a Wrangler command that reads the file just then fails (#871).
 */
async function serveForThisTest(cwd: string): Promise<Served> {
  const served = await serve(cwd);
  onTestFinished(() => served.dispose());
  return served;
}

/** Runs `sql` on the app's local D1 through Wrangler, with the app stopped: the rows it returns. */
function d1Rows(cwd: string, sql: string): Record<string, unknown>[] {
  const [result] = JSON.parse(
    runWrangler(cwd, ["d1", "execute", "DB", "--local", "--json", "--command", sql]),
  ) as { results: Record<string, unknown>[] }[];
  return result!.results;
}

/**
 * A row as plain values, where D1 and Postgres return the same value differently: each `_at`
 * time as ISO text (D1's text, Postgres's Date), and `is_active` as a boolean (D1's 1).
 */
function plain(row: Record<string, unknown>): Record<string, unknown> {
  const value = (column: string, cell: unknown) => {
    if (cell === null) return null;
    if (column.endsWith("_at")) return new Date(cell as string | Date).toISOString();
    return column === "is_active" ? Boolean(cell) : cell;
  };
  return Object.fromEntries(
    Object.entries(row).map(([column, cell]) => [column, value(column, cell)]),
  );
}

/** A URL with a password, which Hyperdrive requires, even for a server that asks for none. */
function withPassword(url: string): string {
  const withOne = new URL(url);
  if (withOne.password === "") withOne.password = "unused";
  return withOne.toString();
}

/** The files in `dir`, by their path in it, leaving out what Wrangler and the test write there. */
const filesIn = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .filter((file) => !/^\.(?:wrangler|bundle)\//.test(file))
    .sort();

/** Expects `file` to read the same in both folders. */
function expectSameFile(file: string, dir: string, other: string): void {
  expect([file, readFileSync(join(dir, file), "utf8")]).toEqual([
    file,
    readFileSync(join(other, file), "utf8"),
  ]);
}

/** A generated schema without the line naming its migrations' hash. */
const withoutHash = (schema: string) => schema.replace(/^\/\/ schema: \w+$/m, "");

// The Getting started app moves from D1 to Postgres as the Moving to Postgres guide moves it, with
// its Models and code unchanged (#270).
describe("moving the Getting started app from D1 to Postgres", { timeout: 60_000 }, () => {
  let cwd: string;
  let onPostgres: Served;
  let listedOnD1: unknown;
  let database: PgDatabase;

  beforeAll(async () => {
    cwd = copyOfTheApp();
    database = await openPgDatabase();
  });
  afterAll(async () => {
    await onPostgres?.dispose();
    await database?.dispose();
  });

  test("on D1, the app signs up users and lists them", async () => {
    expect(await command(cwd, ["migrate"])).toMatchObject({ code: 0 });
    const onD1 = await serveForThisTest(cwd);

    const signups = [];
    for (const email of ["Jane@example.com", "sam@example.com", "jane@example.com"]) {
      signups.push((await onD1.fetch("POST", { email })).status);
    }
    const listed = await onD1.fetch("GET");

    expect(signups).toEqual([201, 201, 422]);
    const users = listed.body as { email: string; posts: { title: string }[] }[];
    expect(users.map(({ email, posts }) => [email, posts.map((post) => post.title)])).toEqual([
      ["sam@example.com", ["Hello, world"]],
      ["jane@example.com", ["Hello, world"]],
    ]);
  });

  test("on D1, the app lists a post with an empty title, added through Wrangler", async () => {
    // A post with an empty title, which the app can't write, for the copy to keep as empty text.
    d1Rows(
      cwd,
      "INSERT INTO posts (id, user_id, title, created_at, updated_at) " +
        "SELECT '00000000-0000-4000-8000-000000000000', id, '', created_at, updated_at FROM users " +
        "WHERE email = 'sam@example.com'",
    );

    // The list on D1 before the move, for the app on Postgres to match.
    const onD1 = await serveForThisTest(cwd);
    listedOnD1 = (await onD1.fetch("GET")).body;

    const [author] = listedOnD1 as { posts: { title: string }[] }[];
    expect(author!.posts.map((post) => post.title).sort()).toEqual(["", "Hello, world"]);
  });

  test("with arbor.jsonc on PostgreSQL, migrate creates the tables and regenerates the schema, with only its adapter and its UUID columns' type changed", async () => {
    const onD1Schema = readFileSync(join(cwd, "src/db/schema.ts"), "utf8");
    packageJson(cwd, ["pg"]);
    writeFileSync(
      join(cwd, "arbor.jsonc"),
      readFileSync(join(move, "arbor.jsonc"), "utf8").replaceAll(guideUrl, database.url),
    );
    rmSync(join(cwd, "migrations"), { recursive: true });
    cpSync(join(move, "migrations"), join(cwd, "migrations"), { recursive: true });

    const migrated = await command(cwd, ["migrate"]);

    expect(migrated).toMatchObject({ code: 0 });
    const { rows } = await database.pool.query({
      text: "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    });
    expect(rows.map((row) => row["tablename"])).toEqual(["posts", "schema_migrations", "users"]);
    const onPostgres = readFileSync(join(cwd, "src/db/schema.ts"), "utf8");
    expect(withoutHash(onPostgres)).toBe(
      withoutHash(onD1Schema)
        .replace(
          'import { d1 } from "@forestfuture/arbor/d1";',
          'import { postgresql } from "@forestfuture/arbor/postgresql";',
        )
        .replace('adapter: d1({ binding: "DB" })', 'adapter: postgresql({ binding: "HYPERDRIVE" })')
        // A UUID column is a uuid attribute (#507), where D1's TEXT key is a string.
        .replaceAll(
          'id: { type: "string", null: false, generateId: true }',
          'id: { type: "uuid", null: false, generateId: true }',
        )
        .replace(
          'userId: { type: "string", null: false }',
          'userId: { type: "uuid", null: false }',
        ),
    );
  });

  test("with Hyperdrive bound beside D1, copy-data.sh copies every row as D1 holds it, empty text as empty text", async () => {
    writeFileSync(
      join(cwd, "wrangler.jsonc"),
      readFileSync(join(move, "wrangler.jsonc"), "utf8").replaceAll(guideUrl, hyperdriveUrl()),
    );

    execFileSync("sh", [join(move, "copy-data.sh"), "--local", "users", "posts"], {
      cwd,
      env: { ...process.env, DATABASE_URL: database.url, PATH: `${bin}:${process.env["PATH"]}` },
      stdio: "pipe",
    });

    for (const table of ["users", "posts"]) {
      const query = `SELECT * FROM ${table} ORDER BY id`;
      const { rows } = await database.pool.query({ text: query });
      const onD1Rows = d1Rows(cwd, query).map(plain);
      expect([table, (rows as Record<string, unknown>[]).map(plain)]).toEqual([table, onD1Rows]);
    }
    const titles = await database.pool.query({ text: "SELECT title FROM posts" });
    expect(titles.rows.map((row) => row["title"])).toContain("");
  });

  test("on Hyperdrive, the same code lists the same users, and signs up more", async () => {
    onPostgres = await serve(cwd);

    const listed = await onPostgres.fetch("GET");
    const signedUp = await onPostgres.fetch("POST", { email: "Kim@example.com" });
    const again = await onPostgres.fetch("POST", { email: "kim@example.com" });
    const after = await onPostgres.fetch("GET");

    expect(listed).toEqual({ status: 200, body: listedOnD1 });
    expect([signedUp.status, again]).toEqual([
      201,
      { status: 422, body: { errors: ["Email has already been taken"] } },
    ]);
    expect((after.body as { email: string }[]).map((user) => user.email)).toEqual([
      "kim@example.com",
      "sam@example.com",
      "jane@example.com",
    ]);
    // Signed up on Postgres, not on the D1 binding still beside it.
    const stored = await database.pool.query({
      text: "SELECT count(*)::int AS n FROM users WHERE email = 'kim@example.com'",
    });
    expect(stored.rows[0]).toEqual({ n: 1 });
  });

  test("after the move, the schema is current", async () => {
    expect(await command(cwd, ["schema", "--check"])).toMatchObject({ code: 0 });
  });

  test("the move changed only the migrations, the schema, and the Wrangler and arbor config", () => {
    const moved = ["arbor.jsonc", "src/db/schema.ts", "wrangler.jsonc"];
    const unchanged = filesIn(app).filter(
      (file) => !file.startsWith("migrations/") && !moved.includes(file),
    );
    // package.json and tsconfig.json stand in for the app's own, which the guide's npm commands change.
    const added = ["package.json", "tsconfig.json"];

    for (const file of unchanged) expectSameFile(file, cwd, app);
    expect(unchanged).toEqual(
      expect.arrayContaining(["src/index.ts", "src/models/user.ts", "src/models/post.ts"]),
    );
    expect(filesIn(cwd)).toEqual(
      [
        ...unchanged,
        ...moved,
        ...filesIn(move).filter((file) => file.startsWith("migrations/")),
        ...added,
      ].sort(),
    );
  });

  /** The Hyperdrive binding's local URL: the test's database, with a password Hyperdrive requires. */
  const hyperdriveUrl = () => withPassword(database.url);
});

// The guide's local database isn't there, so `user:references` takes Postgres's key type, UUID.
test("the guide's Postgres migrations are what the tutorial's g model commands write on Postgres", async () => {
  const cwd = writePgProject(scratch("move-generate-", true), { HYPERDRIVE: { url: guideUrl } });
  // Migrations are named for the UTC second they're written in, so the clock is set.
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());

  vi.setSystemTime(new Date("2026-11-08T09:05:03Z"));
  await command(cwd, ["g", "model", "User", "email:string!:unique", "isActive:boolean!=true"]);
  vi.setSystemTime(new Date("2026-11-08T09:05:04Z"));
  await command(cwd, [
    "g",
    "model",
    "Post",
    "user:references",
    "title:string!",
    "publishedAt:datetime",
  ]);

  for (const file of ["20261108090503_create_users.sql", "20261108090504_create_posts.sql"]) {
    expectSameFile(`migrations/${file}`, cwd, move);
  }
});

test("copy-data.sh refuses a table name that would end the SQL it's written into, before exporting anything", () => {
  const cwd = scratch("move-names-");

  const refused = spawnSync("sh", [join(move, "copy-data.sh"), "--local", "users", 'posts" (id)'], {
    cwd,
    encoding: "utf8",
  });

  expect([refused.status, refused.stderr]).toEqual([
    1,
    `copy-data.sh: can't copy a table named 'posts" (id)'\n`,
  ]);
});
