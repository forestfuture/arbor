import { afterAll, afterEach, beforeAll, describe, expect, test } from "vite-plus/test";
import { Model } from "../../../packages/arbor/src/index.ts";
import { connect } from "../../../packages/arbor/src/adapters/mysql/index.ts";
import { openMysqlDatabase, type MysqlDatabase } from "../../support/mysql.ts";

class Reading extends Model.define({ id: { type: "integer", null: false }, value: "real" }) {
  static table = "readings";
}

// MySQL sends a double's every digit as text, and mysql2's own parser reads some numbers with 16
// digits a digit off (#784): these are counterexamples the real-attribute properties found.
describe("the MySQL adapter's doubles", () => {
  let database: MysqlDatabase;
  const readings = () => connect(database.url).model(Reading);

  beforeAll(async () => {
    database = await openMysqlDatabase([]);
    await database.pool.query("CREATE TABLE readings (id BIGINT PRIMARY KEY, value DOUBLE)");
  });
  afterAll(() => database.dispose());
  afterEach(async () => {
    await database.pool.query("DELETE FROM readings");
  });

  test("a DOUBLE reads as the number saved, every digit of it", async () => {
    const values = [984.1509887336941, 950295659406.5859];
    await readings().insertAll(values.map((value, index) => ({ id: index + 1, value })));

    expect((await readings().find([1, 2])).map(({ value }) => value)).toEqual(values);
    expect(await readings().order({ id: "asc" }).pluck("value")).toEqual(values);
  });
});
