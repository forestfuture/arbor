import { afterAll, afterEach, beforeAll, describe, expect, test } from "vite-plus/test";
import { Model } from "../../../packages/arbor/src/index.ts";
import { connect } from "../../../packages/arbor/src/adapters/mysql/index.ts";
import { openMysqlDatabase, type MysqlDatabase } from "../../support/mysql.ts";

class Order extends Model.define({
  shopId: { type: "integer", null: false },
  id: { type: "integer", null: false },
  status: { type: "string", null: false },
}) {
  static table = "orders";
  static primaryKey = ["shopId", "id"] as const;
}

// MySQL can generate one column of a composite key, and its insert id says only that one (#650).
describe("a composite key with a column MySQL generates", () => {
  let database: MysqlDatabase;

  beforeAll(async () => {
    database = await openMysqlDatabase([]);
    await database.pool.query(
      "CREATE TABLE orders (shop_id INT NOT NULL, id INT NOT NULL AUTO_INCREMENT, " +
        "status VARCHAR(20) NOT NULL DEFAULT 'open', PRIMARY KEY (shop_id, id), KEY (id))",
    );
  });
  afterAll(() => database.dispose());
  afterEach(() => database.pool.query("DELETE FROM orders"));

  const orders = () => connect(database.url).model(Order);

  test("reads a created record's row back by it and the values given", async () => {
    await orders().createOrThrow({ shopId: 1 });

    const order = await orders().createOrThrow({ shopId: 2 });

    expect([order.shopId, order.id > 0, order.status]).toEqual([2, true, "open"]);
    expect((await orders().find([2, order.id])).shopId).toBe(2);
  });

  test("refuses a record that leaves out a column nothing generates", async () => {
    await expect(orders().createOrThrow({ id: 5 })).rejects.toThrow(/shop_id/);
    expect(await orders().count()).toBe(0);
  });
});

class Label extends Model.define({
  locale: { type: "string", null: false },
  name: { type: "string", null: false },
}) {
  static table = "labels";
  static primaryKey = ["locale", "name"] as const;
}

// Keys are listed in a JSON_TABLE, whose columns have the connection's collation (#650).
describe("a composite key whose columns have collations of their own", () => {
  let database: MysqlDatabase;

  beforeAll(async () => {
    database = await openMysqlDatabase([]);
    await database.pool.query(
      "CREATE TABLE labels (locale VARCHAR(5) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, " +
        "name VARCHAR(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL, PRIMARY KEY (locale, name))",
    );
    await database.pool.query(
      "INSERT INTO labels VALUES ('en', 'Été'), ('EN', 'Été'), ('en', 'Hat')",
    );
  });
  afterAll(() => database.dispose());

  const labels = () => connect(database.url).model(Label);

  test("is found among several in its columns' collations", async () => {
    const found = await labels().find(["en", "Hat"], ["en", "Été"]);

    expect(found.map(({ locale, name }) => `${locale} ${name}`)).toEqual(["en Hat", "en Été"]);
  });

  test("is left out of the others in its columns' collations", async () => {
    const left = await labels().find(["en", "Été"]);

    const others = await labels().excluding(left).order({ name: "asc" }).ids();

    expect(others).toEqual([
      ["EN", "Été"],
      ["en", "Hat"],
    ]);
  });
});
