import { afterAll, beforeAll, describe, expect, test, vi } from "vite-plus/test";
import { runConsole } from "../../../packages/arbor/cli/console/command.ts";
import { runGenerate } from "../../../packages/arbor/cli/generate/command.ts";
import { runMigrate } from "../../../packages/arbor/cli/migrate/command.ts";
import { capturedStreams } from "../../support/console.ts";
import { openMysqlDatabase, type MysqlDatabase } from "../../support/mysql.ts";
import { writeMysqlProject } from "../../support/mysql-project.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();
const quiet = () => {};

// The console on a /mysql project (#700): a project generated, migrated and opened by the command.
describe("console, on /mysql", () => {
  let database: MysqlDatabase;
  let cwd: string;
  let name: string;
  let host: string;
  beforeAll(async () => {
    database = await openMysqlDatabase([]);
    ({ hostname: host, pathname: name } = new URL(database.url));
    name = name.slice(1);
    cwd = writeMysqlProject(scratch("mysql-console-", true), {
      DB: { url: database.url, remoteUrl: "${CONSOLE_REMOTE_URL}" },
    });
    await runGenerate({ cwd, kind: "model", name: "Product", columns: ["name:string!"] }, quiet);
    const io = capturedStreams();
    await runMigrate({ cwd }, quiet, { input: io.input, output: io.output, terminal: false });
  });
  afterAll(() => database.dispose());

  /** What `console -e` printed on each stream, and its exit code. */
  async function evaluating(code: string, options: { remote?: boolean; yes?: boolean } = {}) {
    const { input, output, error, seen } = capturedStreams();
    const exitCode = await runConsole({ cwd, eval: code, ...options }, quiet, {
      input,
      output,
      error,
    });
    return { exitCode, ...seen };
  }

  test("opens the local database on a Pool the project's connect takes, whose records it saves and finds", async () => {
    const created = await evaluating('(await Product.create({ name: "Lamp" })).name');
    const found = await evaluating("(await Product.first()).name");

    expect([created.exitCode, created.stdout]).toEqual([0, "Lamp\n"]);
    expect(created.stderr).toBe(`Local database DB (${name} on ${host})\nModels: Product\n`);
    expect(found.stdout).toBe("Lamp\n");
    const [rows] = await database.pool.query("SELECT name FROM products");
    expect(rows).toEqual([{ name: "Lamp" }]);
  });

  test("--remote opens the remoteUrl's database, after --yes", async () => {
    vi.stubEnv("CONSOLE_REMOTE_URL", database.url);
    afterAll(() => void vi.unstubAllEnvs());

    const run = await evaluating("await Product.count()", { remote: true, yes: true });

    expect([run.exitCode, run.stderr.split("\n")[0]]).toEqual([
      0,
      `Remote database DB (${name} on ${host})`,
    ]);
  });

  // A Model's statics read the binding's variable first; the console points it at its own database.
  test("uses its database when the binding's variable names another, then puts the variable back", async () => {
    vi.stubEnv("DB", "mysql://root@localhost:1/elsewhere");

    const run = await evaluating("await Product.count()");

    expect([run.exitCode, run.stdout]).toEqual([0, "1\n"]);
    expect(process.env["DB"]).toBe("mysql://root@localhost:1/elsewhere");
    vi.unstubAllEnvs();
  });
});
