import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { contains, eq, Model, startsWith } from "../../../packages/arbor/src/index.ts";
import { connect } from "../../../packages/arbor/src/adapters/mysql/index.ts";
import { openMysqlDatabase, type MysqlDatabase } from "../../support/mysql.ts";

const fixture = new URL("../../fixtures/mysql/fixture.sql", import.meta.url);

class Sample extends Model.define({ id: { type: "integer", null: false }, label: "string" }) {
  static table = "samples";
}

// MySQL's and MariaDB's lower() fold every letter Unicode has, where SQLite's folds ASCII only,
// so ignoring case finds "Émile" for "émile" here, in a column whose binary collation compares
// it exactly otherwise (the case-folding allowed difference).
describe("ignoring case on MySQL", () => {
  let database: MysqlDatabase;

  beforeAll(async () => {
    database = await openMysqlDatabase([fixture]);
    await database.pool.query("INSERT INTO samples (id, label) VALUES (1, 'Émile')");
  });
  afterAll(() => database.dispose());

  test("folds letters beyond ASCII, in pattern conditions and eq", async () => {
    const samples = connect(database.url).model(Sample);
    const ignoringCase = { caseSensitive: false };

    expect(await samples.where({ label: startsWith("émile") }).pluck("id")).toEqual([1]);
    expect(await samples.where({ label: contains("ÉM") }).pluck("id")).toEqual([1]);
    expect(await samples.where({ label: eq("émile", ignoringCase) }).pluck("id")).toEqual([1]);
    expect(await samples.where({ label: eq(["ÉMILE"], ignoringCase) }).pluck("id")).toEqual([1]);
    expect(
      await samples.where({ label: startsWith("émile", { caseSensitive: true }) }).pluck("id"),
    ).toEqual([]);
  });
});
