import { spawn } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { ArborError, Model } from "../../../packages/arbor/src/index.ts";
import { connect, type SqliteHandle } from "../../../packages/arbor/src/adapters/sqlite/index.ts";
import { openSqliteFile, usersTable } from "../../support/sqlite.ts";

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
    };

    expect(() => connect(old)).toThrow(
      new ArborError(
        "SQLite 3.40.1 is older than 3.41, which the /sqlite entry needs; use a newer Node.js or Bun",
      ),
    );
  });
});
