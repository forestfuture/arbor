import { afterAll, afterEach, beforeAll, describe, expect, test } from "vite-plus/test";
import { Model } from "../../../packages/arbor/src/index.ts";
import { connect } from "../../../packages/arbor/src/adapters/mysql/index.ts";
import { openMysqlDatabase, type MysqlDatabase } from "../../support/mysql.ts";

class Reading extends Model.define({
  id: { type: "integer", null: false },
  value: "real",
  gauge: "real",
}) {
  static table = "readings";
}

// MySQL sends a double's or a float's every digit as text, and mysql2's own parser before 3.25.0
// reads some numbers with 16 digits a digit off (#784). From 3.25.0 these pass without the
// adapter's typeCast too.
describe("the MySQL adapter's doubles and floats", () => {
  let database: MysqlDatabase;
  const readings = () => connect(database.url).model(Reading);

  beforeAll(async () => {
    database = await openMysqlDatabase([]);
    await database.pool.query(
      "CREATE TABLE readings (id BIGINT PRIMARY KEY, value DOUBLE, gauge FLOAT(17,15))",
    );
  });
  afterAll(() => database.dispose());
  afterEach(async () => {
    await database.pool.query("DELETE FROM readings");
  });

  // Counterexamples the real-attribute properties found.
  test("a DOUBLE reads as the number saved, every digit of it", async () => {
    const values = [984.1509887336941, 950295659406.5859];
    await readings().insertAll(values.map((value, index) => ({ id: index + 1, value })));

    expect((await readings().find([1, 2])).map(({ value }) => value)).toEqual(values);
    expect(await readings().order({ id: "asc" }).pluck("value")).toEqual(values);
  });

  // A display width, deprecated but still taken, sends a FLOAT with its width's decimals:
  // 9.007280349731445 here. A plain FLOAT is sent as its shortest text, which mysql2 reads exactly.
  test("a FLOAT with a display width reads as the float MySQL holds", async () => {
    await readings().create({ id: 1, gauge: 9.00728 });

    expect((await readings().find(1)).gauge).toBe(Math.fround(9.00728));
  });
});
