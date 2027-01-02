import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { Model, RecordNotFound, withDatabase } from "../../../packages/arbor/src/index.ts";
import { connect } from "../../../packages/arbor/src/adapters/postgresql/index.ts";
import { openPgSchema, type PgSchema } from "../../support/pg.ts";

class Price extends Model.define({
  shop: { type: "string", null: false },
  amount: { type: "decimal", null: false },
}) {
  static table = "prices";
  static primaryKey = ["shop", "amount"] as const;
}

class Reading extends Model.define({
  device: { type: "string", null: false },
  at: { type: "datetime", null: false },
  level: "integer",
}) {
  static table = "readings";
  static primaryKey = ["device", "at"] as const;
}

// Postgres cuts text and rounds numbers converted to a column's own type, so a list of keys must be
// compared as given, as one value is (#650).
describe("keys past a composite key's column sizes on Postgres", () => {
  let schema: PgSchema;

  beforeAll(async () => {
    schema = await openPgSchema();
    await schema.pool.query({
      text: "CREATE TABLE prices (shop VARCHAR(4), amount NUMERIC(10, 2), PRIMARY KEY (shop, amount))",
    });
  });
  beforeEach(async () => {
    await schema.pool.query({ text: "DELETE FROM prices" });
    await schema.pool.query({ text: "INSERT INTO prices VALUES ('beta', 1.50), ('beta', 2.50)" });
  });
  afterAll(() => schema.dispose());

  const prices = () => connect(schema.url).model(Price);
  const deletePrice = (shop: string, amount: string) =>
    withDatabase(connect(schema.url), () => Price.delete([shop, amount]));

  test("delete no row for text that only matches once cut", async () => {
    expect(await deletePrice("beta   ", "1.50")).toBe(0);
    expect(await prices().count()).toBe(2);
  });

  test("find no record for a number that only matches once rounded", async () => {
    const found = prices().find([
      ["beta", "1.501"],
      ["beta", "2.50"],
    ]);

    await expect(found).rejects.toBeInstanceOf(RecordNotFound);
  });

  test("match nothing for text longer than the column holds", async () => {
    expect(await deletePrice("a longer name", "1.50")).toBe(0);
  });

  test("find the records whose keys are given in full", async () => {
    const found = await prices().find([
      ["beta", "2.50"],
      ["beta", "1.50"],
    ]);

    expect(found.map(({ amount }) => amount)).toEqual(["2.5", "1.5"]);
  });
});

describe("batches over a composite key's times on Postgres", () => {
  let schema: PgSchema;

  beforeAll(async () => {
    schema = await openPgSchema();
    await schema.pool.query({
      text: "CREATE TABLE readings (device TEXT, at TIMESTAMPTZ, level INT, PRIMARY KEY (device, at))",
    });
  });
  afterAll(() => schema.dispose());

  test("yield both rows whose times differ by less than a millisecond", async () => {
    await schema.pool.query({
      text: "INSERT INTO readings VALUES ('attic', '2027-01-01 00:00:00.000100Z', 1), ('attic', '2027-01-01 00:00:00.000200Z', 2)",
    });
    const levels: unknown[] = [];

    for await (const { level } of connect(schema.url).model(Reading).findEach()) levels.push(level);

    expect(levels).toEqual([1, 2]);
  });
});
