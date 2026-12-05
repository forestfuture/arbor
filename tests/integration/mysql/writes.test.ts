import { afterAll, afterEach, beforeAll, describe, expect, test } from "vite-plus/test";
import { Model } from "../../../packages/arbor/src/index.ts";
import { connect } from "../../../packages/arbor/src/adapters/mysql/index.ts";
import { integrationServer, openMysqlDatabase, type MysqlDatabase } from "../../support/mysql.ts";

/** Whether the server is MySQL's: MariaDB returns a plain insert's rows with RETURNING (#698). */
const isMysql = integrationServer() === "MYSQL_URL";

/** What a refusal calls the server. */
const databaseName = isMysql ? "MySQL" : "MariaDB";

const fixture = new URL("../../fixtures/mysql/fixture.sql", import.meta.url);

class User extends Model.define({
  id: { type: "integer", null: false },
  email: { type: "string", null: false },
  role: "string",
  isActive: { type: "boolean", null: false },
  createdAt: "datetime",
}) {
  static table = "users";
}

class Sample extends Model.define({ id: { type: "integer", null: false }, ratio: "real" }) {
  static table = "samples";
}

/** The SQL a Database sends, as its `onQuery` hears it, with its bound values. */
function listened() {
  const sent: { sql: string; params: readonly unknown[] }[] = [];
  return {
    sent,
    onQuery: (event: { sql: string; params: readonly unknown[] }) =>
      void sent.push({ sql: event.sql, params: event.params }),
  };
}

// What MySQL does that the conformance suite can't say: it has no RETURNING, so a write's rows
// are read back; an upsert can't name its unique index; a DATETIME holds no zone (#697); and a
// real in a JSON value travels as its text (#775).
describe("the MySQL adapter's writes", () => {
  let database: MysqlDatabase;

  beforeAll(async () => {
    database = await openMysqlDatabase([fixture]);
  });
  afterAll(() => database.dispose());
  afterEach(async () => {
    await database.pool.query("DELETE FROM users");
    await database.pool.query("DELETE FROM samples");
  });

  // The read is part of its write, sent in its transaction: onQuery hears the write alone.
  test("a created record's row is read back by the key MySQL generated, defaults and all", async () => {
    const { sent, onQuery } = listened();
    const db = connect(database.url, { onQuery });

    const made = await db.model(User).create({ email: "jane@example.com" });

    expect([made.id > 0, made.isActive]).toEqual([true, true]);
    expect(sent).toHaveLength(1);
  });

  test("rows that give their keys are read back by them", async () => {
    const db = connect(database.url);

    const result = await db.model(User).insertAll(
      [
        { id: 7, email: "jane@example.com" },
        { id: 8, email: "sam@example.com" },
      ],
      { returning: ["id", "isActive"] },
    );

    expect(result.rows.map((row) => [row.id, row.isActive])).toEqual([
      [7, true],
      [8, true],
    ]);
  });

  test.runIf(isMysql)(
    "a bulk insert whose keys MySQL generates returns no rows when returning is left out",
    async () => {
      const users = connect(database.url).model(User);

      const result = await users.insertAll([
        { email: "jane@example.com" },
        { email: "sam@example.com" },
      ]);

      expect([result.rows, result.rowsAffected]).toEqual([[], 2]);
    },
  );

  const refusingBulkInserts: [string, { onDuplicate?: "skip" }][] = [
    ["skips duplicates", { onDuplicate: "skip" }],
  ];
  if (isMysql) refusingBulkInserts.unshift(["inserts", {}]);

  test.each(refusingBulkInserts)(
    "a bulk insert whose keys the database generates and that %s refuses a returning, writing nothing",
    async (_, options) => {
      const users = connect(database.url).model(User);

      const write = users.insertAll([{ email: "kim@example.com" }, { email: "lee@example.com" }], {
        ...options,
        returning: ["id"],
      });

      await expect(write).rejects.toThrow(
        new TypeError(
          `${databaseName} can't return the rows of a bulk insert whose keys the database ` +
            "generates: its AUTO_INCREMENT keys aren't sure to be consecutive, and a skipped duplicate has none. Give " +
            "each row its key, or leave returning out",
        ),
      );
      expect(await users.count()).toBe(0);
    },
  );

  test("an upsert can't name the unique index it matches on", async () => {
    const db = connect(database.url);

    await expect(
      db.model(User).upsertAll([{ email: "jane@example.com", role: "admin" }], {
        uniqueBy: "email",
      }),
    ).rejects.toThrow(
      new TypeError(
        `${databaseName} can't name the unique index an upsert matches on: it updates the row ` +
          "any unique index finds, so uniqueBy (email) can't be honored; leave uniqueBy out",
      ),
    );
  });

  test("an upsert whose rows don't give their keys can't return them", async () => {
    const users = connect(database.url).model(User);

    await expect(
      users.upsertAll([{ email: "jane@example.com" }], { returning: ["id"] }),
    ).rejects.toThrow(
      new TypeError(
        `${databaseName} can't return the rows of an upsert whose rows don't give their primary ` +
          "key: give each row its key, or leave returning out",
      ),
    );
  });

  test("an upsert counts a row it updated twice, as MySQL does (upsert-count)", async () => {
    const db = connect(database.url);
    const jane = await db.model(User).create({ email: "jane@example.com" });

    const result = await db.model(User).upsertAll(
      [
        { id: jane.id, email: "jane@example.com", role: "admin" },
        { id: jane.id + 1, email: "sam@example.com", role: "member" },
      ],
      { returning: ["role"] },
    );

    expect(result.rowsAffected).toBe(3);
    expect(result.rows.map((row) => row.role)).toEqual(["admin", "member"]);
  });

  // MariaDB unquotes a JSON null as the text "null" (#698).
  test("a bulk write's missing text is stored as NULL, and the text null as itself", async () => {
    const users = connect(database.url).model(User);

    await users.insertAll([
      { id: 1, email: "jane@example.com", role: null },
      { id: 2, email: "sam@example.com", role: "null" },
    ]);

    const [rows] = await database.pool.query("SELECT id, role FROM users ORDER BY id");
    expect(rows).toEqual([
      { id: 1, role: null },
      { id: 2, role: "null" },
    ]);
  });

  // The text compares in a binary collation, whichever server: MySQL's utf8mb4_0900_bin, or
  // MariaDB's utf8mb4_nopad_bin, as one connect() finds when it first connects (#698).
  test("an upsert's touch notices a change of case the column's collation ignores", async () => {
    class Stamped extends Model.define({
      id: { type: "integer", null: false },
      email: { type: "string", null: false },
      role: "string",
      updatedAt: "datetime",
    }) {
      static table = "users";
    }
    const past = new Date("2020-01-01T00:00:00.000Z");
    const users = connect(database.url).model(Stamped);
    await users.insert({ id: 1, email: "jane@example.com", role: "admin", updatedAt: past });

    await users.upsert({ id: 1, email: "jane@example.com", role: "Admin" });

    const { role, updatedAt } = await users.find(1);
    expect(role).toBe("Admin");
    expect(updatedAt).not.toEqual(past);
  });

  describe("a time", () => {
    const createdAt = new Date("2026-01-02T03:04:05.678Z");

    test("is stored as UTC with no zone, which a DATETIME holds", async () => {
      const made = await connect(database.url)
        .model(User)
        .create({ email: "jane@example.com", createdAt });
      const [rows] = await database.pool.query({
        sql: "SELECT CAST(created_at AS CHAR) AS held FROM users WHERE id = ?",
        values: [made.id],
      });

      expect((rows as { held: string }[])[0]!.held).toBe("2026-01-02 03:04:05.678000");
    });

    test("is shown to onQuery as ISO text", async () => {
      const { sent, onQuery } = listened();

      await connect(database.url, { onQuery })
        .model(User)
        .create({ email: "jane@example.com", createdAt });

      expect(sent[0]!.params).toContain("2026-01-02T03:04:05.678Z");
    });

    test("is read back as the time saved", async () => {
      const users = connect(database.url).model(User);
      const made = await users.create({ email: "jane@example.com", createdAt });

      expect((await users.find(made.id)).createdAt).toEqual(createdAt);
    });
  });

  // MySQL's JSON parser rounds this double before 9.5, where its conversion from text doesn't.
  describe("a real in a bulk write's rows or a list", () => {
    const ratio = 0.9103171217409103;

    test("is shown to onQuery as its text", async () => {
      const { sent, onQuery } = listened();
      const samples = connect(database.url, { onQuery }).model(Sample);

      await samples.insertAll([{ id: 1, ratio }]);
      await samples.where({ ratio: [ratio, 0.25] }).pluck("id");

      expect(sent.map(({ params }) => params)).toEqual([
        ['[[1,"0.9103171217409103"]]'],
        ['["0.9103171217409103","0.25"]'],
      ]);
    });
  });
});
