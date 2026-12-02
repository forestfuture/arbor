import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vite-plus/test";
import { Model, NoDatabase, withDatabase } from "../../../packages/arbor/src/index.ts";
import { connect, postgresql } from "../../../packages/arbor/src/adapters/postgresql/index.ts";
import { openPgSchema, type PgSchema } from "../../support/pg.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();

/** A binding of this file's own: the test environment's DATABASE_URL names the server, not a schema. */
const BINDING = "STATICS_DATABASE_URL";

abstract class PgRecord extends Model {
  static override schema = { adapter: postgresql({ binding: BINDING }), tables: {} };
}

class User extends PgRecord.define({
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

// Outside a Worker, a Model's binding is the process's environment variable of that name (#689).
describe("a Model's statics on Node", () => {
  let schema: PgSchema;

  beforeAll(async () => {
    schema = await openPgSchema();
  });
  afterAll(() => schema.dispose());
  afterEach(() => void vi.unstubAllEnvs());

  test("with the binding's variable set, statics find the database with no withDatabase", async () => {
    vi.stubEnv(BINDING, schema.url);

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

  test("with the variable unset, the only request database serves", async () => {
    vi.stubEnv(BINDING, undefined);

    const email = await withDatabase(connect(schema.url), async () => {
      const made = await User.create({ email: "request@example.com" });
      return (await User.find(made.id)).email;
    });

    expect(email).toBe("request@example.com");
  });

  test("a request database opened from the variable's value serves", async () => {
    vi.stubEnv(BINDING, schema.url);
    const { sent, onQuery } = listened();

    await withDatabase(connect(schema.url, { onQuery }), () => User.count());

    expect(sent).toHaveLength(1);
  });

  test("a request database opened from something else doesn't: the binding's own serves", async () => {
    vi.stubEnv(BINDING, schema.url);
    const { sent, onQuery } = listened();
    await withDatabase(connect(schema.url), () => User.create({ email: "own@example.com" }));

    const count = await withDatabase(connect(schema.pool, { onQuery }), () =>
      User.where({ email: "own@example.com" }).count(),
    );

    expect([count, sent]).toEqual([1, []]);
  });

  test("the binding's own database keeps a pooled connection between queries", async () => {
    vi.stubEnv(BINDING, schema.url);

    await User.count();
    await User.count();

    expect(await schema.connections()).toBe(1);
  });

  test("the binding's own database never holds the process open", async () => {
    const script = join(scratch("pg-exit-"), "count.ts");
    const library = (path: string) =>
      JSON.stringify(new URL(`../../../packages/arbor/src/${path}`, import.meta.url).pathname);
    writeFileSync(
      script,
      `import { Model } from ${library("index.ts")};
      import { postgresql } from ${library("adapters/postgresql/index.ts")};
      class User extends Model.define({ id: "integer" }) {
        static schema = { adapter: postgresql({ binding: "${BINDING}" }), tables: {} };
        static table = "users";
      }
      console.log(await User.count());`,
    );
    const started = Date.now();
    const child = spawn(process.execPath, [script], {
      env: { ...process.env, [BINDING]: schema.url },
      stdio: ["ignore", "pipe", "inherit"],
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));

    const code = await new Promise((resolve) => child.on("exit", resolve));

    // pg's pool closes an idle client after 10 seconds, so an exit well before that is the pool letting go.
    expect([code, output, Date.now() - started < 5_000]).toEqual([
      0,
      expect.stringMatching(/^\d+\n$/),
      true,
    ]);
  });
});
