import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, test, vi } from "vite-plus/test";
import { cli } from "../../../packages/arbor/cli/adapters/sqlite/plugin.ts";
import { runConsole } from "../../../packages/arbor/cli/console/command.ts";
import { runGenerate } from "../../../packages/arbor/cli/generate/command.ts";
import { capturedStreams } from "../../support/console.ts";
import { scratchDirs } from "../../support/scratch.ts";
import { migrateSqliteProject, writeSqliteProject } from "../../support/sqlite-project.ts";

const scratch = scratchDirs();
const quiet = () => {};

/** What `console -e` printed on each stream in `cwd`, and its exit code. */
async function evaluating(
  cwd: string,
  code: string,
  options: { remote?: boolean; yes?: boolean; sandbox?: boolean } = {},
) {
  const { input, output, error, seen } = capturedStreams();
  const said: string[] = [];
  const exitCode = await runConsole({ cwd, eval: code, ...options }, (line) => said.push(line), {
    input,
    output,
    error,
  });
  return { exitCode, ...seen, said };
}

/** The chosen database, as the command hands it to the plugin, for a project in `cwd`. */
const chosen = (cwd: string, entry: Record<string, unknown> = {}) => ({
  binding: "DATABASE_URL",
  entry,
  configFile: join(cwd, "arbor.jsonc"),
  migrationsDir: join(cwd, "migrations"),
  migrationsTable: "schema_migrations",
});

// The console on a /sqlite project (#694): a project generated, migrated and opened by the command.
describe("console, on /sqlite", () => {
  let cwd: string;
  beforeAll(async () => {
    cwd = writeSqliteProject(scratch("sqlite-console-", true));
    await runGenerate({ cwd, kind: "model", name: "Product", columns: ["name:string!"] }, quiet);
    await migrateSqliteProject(cwd);
  });

  test("opens the file with the project's Models, whose records it saves and finds", async () => {
    const created = await evaluating(cwd, '(await Product.create({ name: "Lamp" })).name');
    const found = await evaluating(cwd, "(await Product.first()).name");

    expect([created.exitCode, created.stdout, created.stderr]).toEqual([
      0,
      "Lamp\n",
      "Local database DATABASE_URL (storage/development.sqlite3)\nModels: Product\n",
    ]);
    expect(found.stdout).toBe("Lamp\n");
  });

  test("--sandbox works on a copy of the file, which keeps none of its changes (#107)", async () => {
    const before = (await evaluating(cwd, "await Product.count()")).stdout;

    const sandboxed = await evaluating(
      cwd,
      'await Product.create({ name: "Kettle" }); await Product.count()',
      { sandbox: true },
    );

    expect([sandboxed.exitCode, sandboxed.stdout]).toEqual([0, `${Number(before) + 1}\n`]);
    expect(sandboxed.stderr).toBe(
      "Local database DATABASE_URL (storage/development.sqlite3)\nSandbox: changes are discarded on exit\nModels: Product\n",
    );
    expect((await evaluating(cwd, "await Product.count()")).stdout).toBe(before);
  });

  // A Model's statics read the binding's variable first; the console points it at its own file.
  test("uses its file when the binding's variable names another, then puts the variable back", async () => {
    const elsewhere = join(cwd, "elsewhere.sqlite3");
    vi.stubEnv("DATABASE_URL", elsewhere);

    const run = await evaluating(cwd, "await Product.count()");

    expect([run.exitCode, run.stdout]).toEqual([0, "1\n"]);
    expect(process.env["DATABASE_URL"]).toBe(elsewhere);
    expect(existsSync(elsewhere)).toBe(false);
    vi.unstubAllEnvs();
  });

  test("refuses a missing file, saying to migrate, rather than creating an empty one", async () => {
    const empty = writeSqliteProject(scratch("sqlite-console-", true), {
      DATABASE_URL: { path: "db/shop.sqlite3" },
    });
    await runGenerate({ cwd: empty, kind: "model", name: "Product", columns: [] }, quiet);
    await migrateSqliteProject(empty);
    // Removed since, as after a fresh clone with the schema committed.
    rmSync(join(empty, "db"), { recursive: true });

    const run = await evaluating(empty, "1");

    expect([run.exitCode, run.stderr]).toEqual([
      1,
      "DATABASE_URL has no database at db/shop.sqlite3: run `arbor migrate` first\n",
    ]);
    expect(existsSync(join(empty, "db"))).toBe(false);
  });

  test("refuses --remote, since a SQLite file has no remote database", async () => {
    const run = await evaluating(cwd, "1", { remote: true, yes: true });

    expect([run.exitCode, run.stderr]).toEqual([1, "SQLite has no remote database\n"]);
  });

  // The project's own connect opens the file, with the driver its Models use.
  test("hands connect the file, and the entry's driver when it names one", async () => {
    const file = join(cwd, "storage/development.sqlite3");

    const plain = await cli.open(cwd, chosen(cwd), { remote: false, sandbox: false });
    const better = await cli.open(cwd, chosen(cwd, { driver: "better-sqlite3" }), {
      remote: false,
      sandbox: false,
    });

    expect(plain).toMatchObject({ binding: file });
    expect(plain).not.toHaveProperty("connectOptions");
    expect(better).toMatchObject({ binding: file, connectOptions: { driver: "better-sqlite3" } });
  });

  test("keeps its history where node_modules is ignored", () => {
    expect(cli.stateFolder(chosen(cwd))).toBe(join(cwd, "node_modules/.cache/arbor"));
  });
});
