import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import BetterSqlite3 from "better-sqlite3";
import { afterAll, afterEach, describe, expect, onTestFinished, test, vi } from "vite-plus/test";
import { ArborError, Model, withDatabase } from "../../../packages/arbor/src/index.ts";
import { connect, sqlite } from "../../../packages/arbor/src/adapters/sqlite/index.ts";
import { openSqliteFile, usersTable } from "../../support/sqlite.ts";

class User extends Model.define({
  id: { type: "integer", null: false },
  email: { type: "string", null: false },
  age: "integer",
}) {
  static table = "users";
}

/** A binding of this file's own, set per test. */
const BINDING = "BETTER_SQLITE3_PATH";

abstract class BetterRecord extends Model {
  static override schema = {
    adapter: sqlite({ binding: BINDING, driver: "better-sqlite3" }),
    tables: {},
  };
}

class Member extends BetterRecord.define({
  id: { type: "integer", null: false },
  email: { type: "string", null: false },
}) {
  static override table = "users";
}

const file = openSqliteFile();
afterAll(() => file.dispose());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** Makes better-sqlite3 look uninstalled: node:module's require can't find it. */
function withoutBetterSqlite3(): void {
  const getBuiltinModule = process.getBuiltinModule.bind(process);
  vi.spyOn(process, "getBuiltinModule").mockImplementation(((id: string) =>
    id === "node:module"
      ? {
          createRequire: () => () => {
            throw Object.assign(new Error("Cannot find module 'better-sqlite3'"), {
              code: "MODULE_NOT_FOUND",
            });
          },
        }
      : getBuiltinModule(id)) as typeof process.getBuiltinModule);
}

// better-sqlite3 as /sqlite's second driver, chosen by name (#693).
describe("the better-sqlite3 driver", () => {
  test("connect(path, { driver }) opens the file with it, and its Models read and write", async () => {
    const users = connect(file.path, { driver: "better-sqlite3" }).model(User);

    const jane = await users.create({ email: "jane@example.com" });

    expect(file.own.prepare("SELECT email FROM users WHERE id = ?").get(jane.id)).toEqual({
      email: "jane@example.com",
    });
  });

  test("puts a file it opens in WAL mode", async () => {
    const path = join(file.folder, "wal.sqlite3");
    new BetterSqlite3(path).exec(usersTable);

    await connect(path, { driver: "better-sqlite3" }).model(User).count();

    expect(new BetterSqlite3(path).pragma("journal_mode", { simple: true })).toBe("wal");
  });

  test("takes a better-sqlite3 Database the app opened, keeping its settings", async () => {
    const handle = new BetterSqlite3(join(file.folder, "handle.sqlite3"));
    onTestFinished(() => void handle.close());
    handle.exec(usersTable);

    await connect(handle).model(User).create({ email: "lee@example.com" });

    expect(handle.pragma("journal_mode", { simple: true })).toBe("delete");
    expect(handle.prepare("SELECT email FROM users").all()).toEqual([{ email: "lee@example.com" }]);
  });

  test("refuses a file: URL, which better-sqlite3 would open as a file of that name", () => {
    const url = pathToFileURL(file.path).href;

    expect(() => connect(url, { driver: "better-sqlite3" })).toThrow(ArborError);
    expect(() => connect(url, { driver: "better-sqlite3" })).toThrow(
      "better-sqlite3 opens a path or :memory:, not a file: URL",
    );
  });

  test("reads what node:sqlite wrote to the same file in this process", async () => {
    await connect(file.path).model(User).create({ email: "kim@example.com" });

    const users = connect(file.path, { driver: "better-sqlite3" }).model(User);

    expect(await users.where({ email: "kim@example.com" }).count()).toBe(1);
  });

  test("says to install it when it's missing", () => {
    withoutBetterSqlite3();

    expect(() => connect(":memory:", { driver: "better-sqlite3" })).toThrow(
      "The better-sqlite3 driver isn't installed; add it with `npm install better-sqlite3`",
    );
  });

  test("is loaded only when named: node:sqlite opens a file without it", async () => {
    withoutBetterSqlite3();

    const { n } = file.own.prepare("SELECT count(*) AS n FROM users").get() as { n: number };

    expect(await connect(file.path).model(User).count()).toBe(n);
  });
});

// A binding names its driver in its schema: `sqlite({ binding, driver })` (#693).
describe("a binding on better-sqlite3", () => {
  test("opens the binding's file with better-sqlite3", async () => {
    vi.stubEnv(BINDING, file.path);
    await Member.create({ email: "alex@example.com" });
    const path = join(file.folder, "missing.sqlite3");
    vi.stubEnv(BINDING, path);
    withoutBetterSqlite3();

    await expect(Member.count()).rejects.toThrow("The better-sqlite3 driver isn't installed");
    expect(
      file.own.prepare("SELECT count(*) AS n FROM users WHERE email = ?").get("alex@example.com"),
    ).toEqual({ n: 1 });
  });

  test("refuses a file: URL", async () => {
    vi.stubEnv(BINDING, pathToFileURL(file.path).href);

    await expect(Member.count()).rejects.toThrow("not a file: URL");
  });

  test("a better-sqlite3 Database on the file serves, matched by its name", async () => {
    vi.stubEnv(BINDING, file.path);
    const handle = new BetterSqlite3(relative(process.cwd(), file.path));
    onTestFinished(() => void handle.close());
    const sent: string[] = [];

    await withDatabase(connect(handle, { onQuery: (event) => sent.push(event.sql) }), () =>
      Member.count(),
    );

    expect(sent).toHaveLength(1);
  });

  test("a node:sqlite Database on the file serves, whatever the binding's driver", async () => {
    vi.stubEnv(BINDING, file.path);
    const sent: string[] = [];

    await withDatabase(connect(file.path, { onQuery: (event) => sent.push(event.sql) }), () =>
      Member.count(),
    );

    expect(sent).toHaveLength(1);
  });

  test("a binding named with two drivers is refused", () => {
    expect(() => sqlite({ binding: BINDING, driver: "node:sqlite" })).toThrow(
      `The binding ${BINDING} names two SQLite drivers, better-sqlite3 and node:sqlite`,
    );
  });
});
