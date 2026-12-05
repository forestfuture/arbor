import { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, describe, expect, test } from "vite-plus/test";
import { Model, RecordNotUnique } from "../../../packages/arbor/src/index.ts";
import {
  connect,
  type SqliteDriverName,
  type SqliteHandle,
} from "../../../packages/arbor/src/adapters/sqlite/index.ts";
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
afterEach(() => file.own.exec("DELETE FROM users; DELETE FROM codes; DELETE FROM legacy"));
const users = (driver?: SqliteDriverName) => connect(file.path, { driver }).model(User);

/** A Model whose integer is stored in a TEXT column. */
class Code extends Model.define({ id: { type: "integer", null: false }, value: "integer" }) {
  static table = "codes";
}
file.own.exec("CREATE TABLE codes (id INTEGER PRIMARY KEY, value TEXT)");

/** A Model whose attribute is stored in a column named `__proto__`, as an older schema might. */
class Legacy extends Model.define({
  id: { type: "integer", null: false },
  note: { type: "string", column: "__proto__" },
}) {
  static table = "legacy";
}
file.own.exec('CREATE TABLE legacy (id INTEGER PRIMARY KEY, "__proto__" TEXT)');

// What /sqlite does with SQLite's own values and transactions, on each driver (#692, #693).
describe.each<SqliteDriverName>(["node:sqlite", "better-sqlite3"])(
  "the /sqlite entry's values on %s",
  (driver) => {
    test("an integer written to a TEXT column is stored as an integer's text", async () => {
      file.own.exec("INSERT INTO codes (id) VALUES (1)");

      await connect(file.path, { driver }).model(Code).where({ id: 1 }).updateAll({ value: 3 });

      expect(file.own.prepare("SELECT value FROM codes").get()).toEqual({ value: "3" });
      file.own.exec("DELETE FROM codes");
    });

    test("an integer reads as a number while it's a safe integer", async () => {
      file.own
        .prepare("INSERT INTO users (id, email, age) VALUES (1, 'jane@example.com', ?)")
        .run(BigInt(Number.MAX_SAFE_INTEGER));

      expect((await users(driver).find(1)).age).toBe(Number.MAX_SAFE_INTEGER);
    });

    test("a column named __proto__ reads as its attribute", async () => {
      file.own.exec(`INSERT INTO legacy (id, "__proto__") VALUES (1, 'kept')`);

      const legacy = await connect(file.path, { driver }).model(Legacy).find(1);

      expect(legacy.note).toBe("kept");
    });

    test("an integer past a safe integer fails when it's read, naming the attribute", async () => {
      file.own.exec(
        "INSERT INTO users (id, email, age) VALUES (1, 'jane@example.com', 9007199254740993)",
      );

      await expect(users(driver).find(1)).rejects.toThrow(
        new TypeError('User: 9007199254740993 isn\'t an integer for "age"'),
      );
    });
  },
);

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
    get isTransaction() {
      return handle.isTransaction;
    },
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
