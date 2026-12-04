import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { contains, eq, Model, startsWith } from "../../../packages/arbor/src/index.ts";
import { connect } from "../../../packages/arbor/src/adapters/postgresql/index.ts";
import { openPgSchema, type PgSchema } from "../../support/pg.ts";

class Sample extends Model.define({ id: { type: "integer", null: false }, label: "string" }) {
  static table = "samples";
}

// Postgres's lower() folds every letter Unicode has, where SQLite's folds ASCII only, so ignoring
// case finds "Émile" for "émile" here (the case-folding allowed difference).
describe("ignoring case on Postgres", () => {
  let schema: PgSchema;

  beforeAll(async () => {
    schema = await openPgSchema();
    await schema.pool.query({ text: "INSERT INTO samples (id, label) VALUES (1, 'Émile')" });
  });
  afterAll(() => schema.dispose());

  test("folds letters beyond ASCII, in pattern conditions and eq", async () => {
    const samples = connect(schema.url).model(Sample);
    const ignoringCase = { caseSensitive: false };

    expect(await samples.where({ label: startsWith("émile") }).pluck("id")).toEqual([1]);
    expect(await samples.where({ label: contains("ÉM") }).pluck("id")).toEqual([1]);
    expect(await samples.where({ label: eq("émile", ignoringCase) }).pluck("id")).toEqual([1]);
    expect(await samples.where({ label: eq(["ÉMILE"], ignoringCase) }).pluck("id")).toEqual([1]);
  });
});
