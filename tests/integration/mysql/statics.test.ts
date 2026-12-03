import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPool } from "mysql2/promise";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vite-plus/test";
import { Model, NoDatabase, withDatabase } from "../../../packages/arbor/src/index.ts";
import { connect, mysql } from "../../../packages/arbor/src/adapters/mysql/index.ts";
import { openMysqlDatabase, serverUrl, type MysqlDatabase } from "../../support/mysql.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();
const fixture = new URL("../../fixtures/mysql/fixture.sql", import.meta.url);

/** A binding of this file's own: the test environment's MYSQL_URL or MARIADB_URL names the server, not a database. */
const BINDING = "STATICS_MYSQL_URL";

abstract class MysqlRecord extends Model {
  static override schema = { adapter: mysql({ binding: BINDING }), tables: {} };
}

class User extends MysqlRecord.define({
  id: { type: "integer", null: false },
  email: { type: "string", null: false },
}) {
  static override table = "users";
}

/** The SQL a Database sends, as its `onQuery` hears it. */
function listened(): { sent: string[]; onQuery: (event: { sql: string }) => void } {
  const sent: string[] = [];
  return { sent, onQuery: (event) => sent.push(event.sql) };
}

// Outside a Worker, a Model's binding is the process's environment variable of that name, and a
// request database serves it when its connections reach the same database (#697).
describe("a Model's statics on Node, with MySQL", () => {
  let database: MysqlDatabase;
  /** The connections open on the test's database now. */
  const connections = async () => {
    const [rows] = await database.pool.query(
      "SELECT COUNT(*) AS open FROM information_schema.PROCESSLIST WHERE DB = DATABASE()",
    );
    // The query's own connection is one of them.
    return Number((rows as { open: number }[])[0]!.open) - 1;
  };

  beforeAll(async () => {
    database = await openMysqlDatabase([fixture]);
  });
  afterAll(() => database.dispose());
  afterEach(() => void vi.unstubAllEnvs());

  test("with the binding's variable set, statics find the database with no withDatabase", async () => {
    vi.stubEnv(BINDING, database.url);

    const made = await User.create({ email: "node@example.com" });

    expect((await User.find(made.id)).email).toBe("node@example.com");
  });

  test.each([
    ["unset", undefined],
    ["empty", ""],
  ])("with the variable %s, throw NoDatabase naming it", async (_, value) => {
    vi.stubEnv(BINDING, value);

    await expect(User.first()).rejects.toThrow(
      new NoDatabase(
        `${BINDING} isn't set in this process's environment; set it, or wrap the code in ` +
          "withDatabase(connect(…), …)",
      ),
    );
  });

  test.each([
    ["the variable's connection string", () => database.url],
    ["a Pool opened on the same database", () => database.pool],
  ])("a request database opened from %s serves", async (_, source) => {
    vi.stubEnv(BINDING, database.url);
    const { sent, onQuery } = listened();

    await withDatabase(connect(source(), { onQuery }), () => User.count());

    expect(sent).toHaveLength(1);
  });

  test("a request database on another database doesn't: the binding's own serves", async () => {
    vi.stubEnv(BINDING, database.url);
    const { sent, onQuery } = listened();
    await withDatabase(connect(database.url), () => User.create({ email: "own@example.com" }));
    const other = createPool({ uri: serverUrl() });

    try {
      const count = await withDatabase(connect(other, { onQuery }), () =>
        User.where({ email: "own@example.com" }).count(),
      );

      expect([count, sent]).toEqual([1, []]);
    } finally {
      await other.end();
    }
  });

  test("the binding's own database keeps a pooled connection between queries", async () => {
    vi.stubEnv(BINDING, database.url);

    await User.count();
    await User.count();

    expect(await connections()).toBe(1);
  });

  test("the binding's own database never holds the process open", async () => {
    const script = join(scratch("mysql-exit-"), "count.ts");
    const library = (path: string) =>
      JSON.stringify(new URL(`../../../packages/arbor/src/${path}`, import.meta.url).pathname);
    writeFileSync(
      script,
      `import { Model } from ${library("index.ts")};
      import { mysql } from ${library("adapters/mysql/index.ts")};
      class User extends Model.define({ id: "integer" }) {
        static schema = { adapter: mysql({ binding: "${BINDING}" }), tables: {} };
        static table = "users";
      }
      console.log(await User.count());`,
    );
    const started = Date.now();
    const child = spawn(process.execPath, [script], {
      env: { ...process.env, [BINDING]: database.url },
      stdio: ["ignore", "pipe", "inherit"],
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));

    const code = await new Promise((resolve) => child.on("exit", resolve));

    // mysql2's pool closes an idle connection after 60 seconds, so an exit well before that is
    // its idle sockets letting the process go.
    expect([code, output, Date.now() - started < 10_000]).toEqual([
      0,
      expect.stringMatching(/^\d+\n$/),
      true,
    ]);
  });
});
