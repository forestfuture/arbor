import { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, describe, expect, test } from "vite-plus/test";
import { Model, RecordNotUnique } from "../../../packages/arbor/src/index.ts";
import { connect, type SqliteHandle } from "../../../packages/arbor/src/adapters/sqlite/index.ts";
import { openSqliteFile } from "../../support/sqlite.ts";

class User extends Model.define({
  id: { type: "integer", null: false },
  email: { type: "string", null: false },
  age: "integer",
}) {
  static table = "users";
}

const file = openSqliteFile();
afterAll(() => file.dispose());
afterEach(() => file.own.exec("DELETE FROM users"));
const users = () => connect(file.path).model(User);

// What /sqlite does with SQLite's own values and transactions (#692).
describe("the /sqlite entry's values", () => {
  test("an integer reads as a number while it's a safe integer", async () => {
    file.own
      .prepare("INSERT INTO users (id, email, age) VALUES (1, 'jane@example.com', ?)")
      .run(BigInt(Number.MAX_SAFE_INTEGER));

    expect((await users().find(1)).age).toBe(Number.MAX_SAFE_INTEGER);
  });

  test("an integer past a safe integer fails when it's read, naming the attribute", async () => {
    file.own.exec(
      "INSERT INTO users (id, email, age) VALUES (1, 'jane@example.com', 9007199254740993)",
    );

    await expect(users().find(1)).rejects.toThrow(
      new TypeError('User: 9007199254740993 isn\'t an integer for "age"'),
    );
  });
});

/**
 * A handle on the file that lets another connection add a user once its first query of users has read, as
 * a write from another process between two queries would.
 */
function handleWritingAfterFirstRead(): SqliteHandle {
  // In WAL mode, as the library opens a file, so a write can commit while a read is open.
  file.own.exec("PRAGMA journal_mode = WAL");
  const handle = new DatabaseSync(file.path);
  let written = false;
  const writeOnce = () => {
    if (!written) file.own.exec("INSERT INTO users (email) VALUES ('lee@example.com')");
    written = true;
  };
  return {
    exec: (sql) => handle.exec(sql),
    prepare(sql) {
      const statement = handle.prepare(sql);
      if (!sql.includes("users")) return statement;
      return {
        all: (...params) => {
          const rows = statement.all(...(params as []));
          writeOnce();
          return rows;
        },
        run: (...params) => statement.run(...(params as [])),
        setReadBigInts: (enabled) => statement.setReadBigInts(enabled),
      };
    },
  };
}

describe("a /sqlite batch", () => {
  test("a batch that fails writes nothing, and leaves the file ready for the next write", async () => {
    const db = connect(file.path);
    const failed = db.batch((b) => [
      b.insert(db.model(User), { email: "sam@example.com" }),
      b.insert(db.model(User), { email: "sam@example.com" }),
    ]);
    await expect(failed).rejects.toThrow(RecordNotUnique);

    await db.model(User).create({ email: "kim@example.com" });

    expect(file.own.prepare("SELECT email FROM users").all()).toEqual([
      { email: "kim@example.com" },
    ]);
  });

  test("a page's count and records read one snapshot, though another connection writes between them", async () => {
    file.own.exec("INSERT INTO users (email) VALUES ('alex@example.com')");

    const page = await connect(handleWritingAfterFirstRead()).model(User).paginate({ perPage: 10 });

    expect([page.total, page.records.length]).toEqual([1, 1]);
  });
});
