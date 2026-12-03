import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { ArborError, Model } from "../../../packages/arbor/src/index.ts";
import { connect, type SqliteHandle } from "../../../packages/arbor/src/adapters/sqlite/index.ts";
import { withProcessVersions, openSqliteFile, usersTable } from "../../support/sqlite.ts";

class User extends Model.define({
  id: { type: "integer", null: false },
  email: { type: "string", null: false },
  age: "integer",
}) {
  static table = "users";
}

const file = openSqliteFile();
afterAll(() => file.dispose());

describe("connect", () => {
  test("opens a path, and its Models read and write the file", async () => {
    const users = connect(file.path).model(User);

    const jane = await users.create({ email: "jane@example.com" });

    expect(file.own.prepare("SELECT email FROM users WHERE id = ?").get(jane.id)).toEqual({
      email: "jane@example.com",
    });
  });

  test("opens a file: URL", async () => {
    const path = join(file.folder, "url.sqlite3");
    new DatabaseSync(path).exec(usersTable);

    await connect(pathToFileURL(path).href).model(User).create({ email: "sam@example.com" });

    expect(new DatabaseSync(path).prepare("SELECT email FROM users").all()).toEqual([
      { email: "sam@example.com" },
    ]);
  });

  test("opens a file: URL with mode=memory in memory, never sharing the file's connection", async () => {
    await connect(file.path).model(User).count();

    await expect(
      connect(`${pathToFileURL(file.path).href}?mode=memory`)
        .model(User)
        .count(),
    ).rejects.toThrow(/no such table/);
  });

  test("takes a handle the app opened, keeping its settings", async () => {
    const handle = new DatabaseSync(join(file.folder, "handle.sqlite3"));
    handle.exec(usersTable);
    const db = connect(handle);

    await db.model(User).create({ email: "lee@example.com" });

    expect(handle.prepare("PRAGMA journal_mode").get()).toEqual({ journal_mode: "delete" });
    expect(handle.prepare("SELECT email FROM users").all()).toEqual([{ email: "lee@example.com" }]);
    handle.close();
  });

  test("puts a file it opens in WAL mode", async () => {
    await connect(file.path).model(User).count();

    expect(file.own.prepare("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
  });

  test("waits for another process's write lock rather than failing at once", async () => {
    const holder = spawn(
      process.execPath,
      [
        "-e",
        `const { DatabaseSync } = require("node:sqlite");
        const db = new DatabaseSync(${JSON.stringify(file.path)});
        db.exec("BEGIN IMMEDIATE");
        console.log("locked");
        setTimeout(() => db.exec("COMMIT"), 1000);`,
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    await new Promise((resolve) => holder.stdout.once("data", resolve));

    const alex = await connect(file.path).model(User).create({ email: "alex@example.com" });

    expect(alex.isPersisted()).toBe(true);
    await new Promise((resolve) => holder.once("exit", resolve));
  });

  test("refuses SQLite older than 3.41, naming its version", () => {
    const real = new DatabaseSync(":memory:");
    const old: SqliteHandle = {
      prepare: (sql) =>
        sql.includes("sqlite_version")
          ? real.prepare("SELECT '3.40.1' AS version")
          : real.prepare(sql),
      exec: (sql) => real.exec(sql),
      isTransaction: false,
    };

    expect(() => connect(old)).toThrow(
      new ArborError(
        "SQLite 3.40.1 is older than 3.41, which the /sqlite entry needs; use a newer Node.js or Bun",
      ),
    );
  });
});

// node:sqlite cuts text at its first NUL before Node.js 24.16 and 26.1, and better-sqlite3 crashes on
// Node.js 22.13, so the entry refuses an older Node.js rather than lose a value (#695).
describe("the Node.js the /sqlite entry runs on", () => {
  const refusal = (node: string) =>
    new ArborError(
      `The /sqlite entry needs Node.js 24.16 or later (26.1 on Node 26), or Bun (this is Node ${node})`,
    );

  test.each(["22.22.0", "24.15.0", "25.9.0", "26.0.0"])(
    "Node.js %s is refused, naming its version, before a file is made",
    (node) => {
      const path = join(file.folder, `on-${node}.sqlite3`);

      expect(() => withProcessVersions({ node }, () => connect(path))).toThrow(refusal(node));
      expect(existsSync(path)).toBe(false);
    },
  );

  test("Node.js 22 is refused a database the app opened itself, naming its version", () => {
    const handle = new DatabaseSync(":memory:");

    expect(() => withProcessVersions({ node: "22.22.0" }, () => connect(handle))).toThrow(
      refusal("22.22.0"),
    );
  });

  test.each(["24.16.0", "26.1.0", "27.0.0"])("Node.js %s opens a file", async (node) => {
    const users = withProcessVersions({ node }, () => connect(file.path)).model(User);

    expect(await users.count()).toBeGreaterThanOrEqual(0);
  });

  test("Bun opens a file, whatever Node.js version it reports", async () => {
    const users = withProcessVersions({ node: "24.3.0", bun: "1.4.5" }, () =>
      connect(file.path),
    ).model(User);

    expect(await users.count()).toBeGreaterThanOrEqual(0);
  });
});
