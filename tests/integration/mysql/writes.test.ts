import { afterAll, afterEach, beforeAll, describe, expect, test } from "vite-plus/test";
import { Model } from "../../../packages/arbor/src/index.ts";
import { connect } from "../../../packages/arbor/src/adapters/mysql/index.ts";
import { openMysqlDatabase, type MysqlDatabase } from "../../support/mysql.ts";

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
// are read back; an upsert can't name its unique index; and a DATETIME holds no zone (#697).
describe("the MySQL adapter's writes", () => {
  let database: MysqlDatabase;

  beforeAll(async () => {
    database = await openMysqlDatabase([fixture]);
  });
  afterAll(() => database.dispose());
  afterEach(async () => {
    await database.pool.query("DELETE FROM users");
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

  test("a bulk insert whose keys MySQL generates returns no rows, and refuses an explicit returning", async () => {
    const db = connect(database.url);
    const users = db.model(User);

    const result = await users.insertAll([
      { email: "jane@example.com" },
      { email: "sam@example.com" },
    ]);

    expect([result.rows, result.rowsAffected]).toEqual([[], 2]);
    await expect(
      users.insertAll([{ email: "kim@example.com" }, { email: "lee@example.com" }], {
        returning: ["id"],
      }),
    ).rejects.toThrow(
      new TypeError(
        "MySQL can't return the rows of a bulk insert whose keys the database generates: its " +
          "AUTO_INCREMENT keys aren't sure to be consecutive. Give each row its key, or leave returning out",
      ),
    );
    expect(await users.count()).toBe(2);
  });

  test("an upsert can't name the unique index it matches on", async () => {
    const db = connect(database.url);

    await expect(
      db.model(User).upsertAll([{ email: "jane@example.com", role: "admin" }], {
        uniqueBy: "email",
      }),
    ).rejects.toThrow(
      new TypeError(
        "MySQL can't name the unique index an upsert matches on: it updates the row any unique " +
          "index finds, so uniqueBy (email) can't be honored; leave uniqueBy out",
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

  test("a time is sent as UTC with no zone, which a DATETIME holds, and onQuery shows it in ISO", async () => {
    const { sent, onQuery } = listened();
    const db = connect(database.url, { onQuery });
    const createdAt = new Date("2026-01-02T03:04:05.678Z");

    const made = await db.model(User).create({ email: "jane@example.com", createdAt });
    const [rows] = await database.pool.query({
      sql: "SELECT CAST(created_at AS CHAR) AS held FROM users WHERE id = ?",
      values: [made.id],
    });

    expect((rows as { held: string }[])[0]!.held).toBe("2026-01-02 03:04:05.678000");
    expect(sent[0]!.params).toContain("2026-01-02T03:04:05.678Z");
    expect((await db.model(User).find(made.id)).createdAt).toEqual(createdAt);
  });
});
