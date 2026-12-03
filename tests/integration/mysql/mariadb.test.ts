import { afterAll, afterEach, beforeAll, describe, expect, test } from "vite-plus/test";
import { Model } from "../../../packages/arbor/src/index.ts";
import { connect } from "../../../packages/arbor/src/adapters/mysql/index.ts";
import { integrationServer, openMysqlDatabase, type MysqlDatabase } from "../../support/mysql.ts";

const fixture = new URL("../../fixtures/mysql/fixture.sql", import.meta.url);

class JsonValue extends Model.define({
  id: { type: "integer", null: false },
  checked: "json",
}) {
  static table = "json_values";
}

class User extends Model.define({
  id: { type: "integer", null: false },
  email: { type: "string", null: false },
  role: "string",
}) {
  static table = "users";
}

// What the /mysql adapter does on MariaDB alone (#698), when integration:mysql runs on the server
// MARIADB_URL names.
describe.runIf(integrationServer() === "MARIADB_URL")("the MySQL adapter on MariaDB", () => {
  let database: MysqlDatabase;

  beforeAll(async () => {
    database = await openMysqlDatabase([fixture]);
  });
  afterAll(() => database.dispose());
  afterEach(async () => {
    await database.pool.query("DELETE FROM users");
    await database.pool.query("DELETE FROM json_values");
  });

  // Its toSql() is MySQL's until then, whose CAST(… AS JSON) MariaDB refuses.
  test("a read written before the database first connects is sent in MariaDB's SQL", async () => {
    await database.pool.query(`INSERT INTO json_values (id, checked) VALUES (1, '{"a":1}')`);
    const sent: string[] = [];
    const db = connect(database.url, { onQuery: ({ sql }) => void sent.push(sql) });
    const matching = db.model(JsonValue).where({ checked: { a: 1 } });
    const written = matching.toSql().sql;

    expect((await matching.toArray()).map(({ id }) => id)).toEqual([1]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toBe(written);
    // oxlint-disable-next-line arbor/no-sql-text -- what's tested is which writer wrote it
    expect(matching.toSql().sql).toBe(sent[0]);
  });

  test("a bulk insert returns the keys MariaDB generates, with RETURNING, in one statement", async () => {
    const statements: string[] = [];
    const db = connect(database.url, { onQuery: ({ sql }) => void statements.push(sql) });

    const result = await db
      .model(User)
      .insertAll([{ email: "jane@example.com" }, { email: "sam@example.com" }], {
        returning: ["id", "email"],
      });

    const [rows] = await database.pool.query("SELECT id, email FROM users ORDER BY id");
    expect(result.rows).toEqual(rows);
    expect([result.rowsAffected, statements.length]).toEqual([2, 1]);
  });

  // Guard: MariaDB takes the derived table's columns in INSERT … SELECT … ON DUPLICATE KEY
  // UPDATE, so a bulk upsert is one statement there too, not a VALUES list in groups.
  test("a bulk upsert updates clashing rows and inserts the rest, in one statement", async () => {
    const statements: string[] = [];
    const db = connect(database.url, { onQuery: ({ sql }) => void statements.push(sql) });
    await db.model(User).insertAll([{ id: 1, email: "jane@example.com", role: "reader" }]);
    statements.length = 0;

    await db.model(User).upsertAll([
      { id: 1, email: "jane@example.com", role: "admin" },
      { id: 2, email: "sam@example.com", role: "reader" },
    ]);

    const [rows] = await database.pool.query("SELECT id, role FROM users ORDER BY id");
    expect(rows).toEqual([
      { id: 1, role: "admin" },
      { id: 2, role: "reader" },
    ]);
    expect(statements).toHaveLength(1);
  });
});
