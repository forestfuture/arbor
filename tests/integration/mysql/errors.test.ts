import { inspect } from "node:util";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vite-plus/test";
import {
  CheckViolation,
  InvalidForeignKey,
  Model,
  RecordNotUnique,
} from "../../../packages/arbor/src/index.ts";
import { connect, type Database } from "../../../packages/arbor/src/adapters/mysql/index.ts";
import { openMysqlDatabase, type MysqlDatabase } from "../../support/mysql.ts";

const fixture = new URL("../../fixtures/mysql/fixture.sql", import.meta.url);

class User extends Model.define({
  id: { type: "integer", null: false },
  email: { type: "string", null: false },
}) {
  static table = "users";
}

class Post extends Model.define({
  id: { type: "integer", null: false },
  userId: { type: "integer", null: false },
  title: { type: "string", null: false },
}) {
  static table = "posts";
}

class Product extends Model.define({
  id: { type: "integer", null: false },
  name: { type: "string", null: false },
  priceCents: { type: "integer", null: false },
}) {
  static table = "products";
}

// A unique index on two columns, which MySQL's error names only as `seats.place`.
class Seat extends Model.define({
  id: { type: "integer", null: false },
  rowName: { type: "string", null: false },
  number: { type: "integer", null: false },
}) {
  static table = "seats";
}

// Attributes the database types more narrowly than the Model: MySQL checks the value.
class Ticket extends Model.define({
  id: { type: "integer", null: false },
  seats: "string",
  day: "string",
}) {
  static table = "tickets";
}

// What MySQL's errors say where D1's can't (the constraint-tables allowed difference), and what
// they never repeat: the values the statement sent.
describe("the MySQL adapter's errors", () => {
  let database: MysqlDatabase;

  beforeAll(async () => {
    database = await openMysqlDatabase([fixture]);
    await database.pool.query(
      "CREATE TABLE seats (id BIGINT AUTO_INCREMENT PRIMARY KEY, row_name VARCHAR(255) NOT NULL, " +
        "number BIGINT NOT NULL, UNIQUE KEY place (row_name, number))",
    );
    await database.pool.query(
      "CREATE TABLE tickets (id BIGINT AUTO_INCREMENT PRIMARY KEY, seats INT, day DATE)",
    );
  });
  afterAll(() => database.dispose());
  afterEach(async () => {
    await database.pool.query("DELETE FROM posts");
    await database.pool.query("DELETE FROM users");
    await database.pool.query("DELETE FROM seats");
  });

  test("a batch's foreign-key failure names its table and columns", async () => {
    const db = connect(database.url);

    const error: unknown = await db
      .batch((b) => [
        b.insert(User, { id: 1, email: "a@example.com" }),
        b.insert(Post, { userId: 99, title: "Orphan" }),
      ])
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(InvalidForeignKey);
    expect(error).toMatchObject({ table: "posts", columns: ["user_id"], attributes: ["userId"] });
    expect(await db.model(User).count()).toBe(0);
  });

  test("a unique failure names its index's columns, read from the database", async () => {
    const db = connect(database.url);
    await db.model(User).create({ email: "twice@example.com" });
    await db.model(Seat).create({ rowName: "A", number: 1 });

    const errors = [
      await db
        .model(User)
        .create({ email: "twice@example.com" })
        .catch((caught: unknown) => caught),
      await db
        .model(Seat)
        .create({ rowName: "A", number: 1 })
        .catch((caught: unknown) => caught),
    ];

    expect(errors).toMatchObject([
      { table: "users", columns: ["email"], attributes: ["email"] },
      { table: "seats", columns: ["row_name", "number"], attributes: ["rowName", "number"] },
    ]);
  });

  // MySQL's "Duplicate entry '…'" repeats the row's key, and mysql2's error keeps the SQL with
  // every value written into it: a log would hold the row.
  test.each([
    [
      "a unique failure",
      RecordNotUnique,
      (db: Database) => db.model(User).create({ email: "kept-secret@example.com" }),
    ],
    [
      "a check failure",
      CheckViolation,
      (db: Database) => db.model(Product).create({ name: "kept-secret", priceCents: -1 }),
    ],
  ])("%s's error, and onQuery's, hold no row's values", async (_, kind, write) => {
    const heard: unknown[] = [];
    const db = connect(database.url, { onQuery: (event) => heard.push(event.error) });
    await db.model(User).create({ email: "kept-secret@example.com" });

    const error: unknown = await write(db).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(kind);
    for (const shown of [error, ...heard]) {
      expect(inspect(shown, { depth: 5 })).not.toContain("kept-secret");
    }
  });

  // MySQL's "Incorrect … value: '…' for column" repeats the value it refused.
  test.each([
    ["an integer column", { seats: "kept-secret" }, "Incorrect integer value"],
    ["a date column", { day: "kept-secret" }, "Incorrect date value"],
  ])(
    "%s's refused value: its error, and onQuery's, hold no value but say why",
    async (_, values, said) => {
      const heard: unknown[] = [];
      const db = connect(database.url, { onQuery: (event) => heard.push(event.error) });

      const error: unknown = await db
        .model(Ticket)
        .create(values)
        .catch((caught: unknown) => caught);

      expect((error as Error).message).toContain(said);
      for (const shown of [error, ...heard]) {
        expect(inspect(shown, { depth: 5 })).not.toContain("kept-secret");
      }
    },
  );
});
