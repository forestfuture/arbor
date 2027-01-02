// A counter cache kept on the records' own table, as a tree's nodes keep how many children each has (#61).
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { belongsTo, hasMany, Model, withDatabase } from "../../packages/arbor/src/index.ts";
import { openHarness, type Harness } from "../support/harness.ts";

class Category extends Model.define({
  id: { type: "integer", null: false },
  parentId: "integer",
  // The same parent's id as text, a mixed-type link.
  parentRef: "string",
  childrenCount: { type: "integer", null: false, default: () => 0 },
  refsCount: { type: "integer", null: false, default: () => 0 },
}) {
  static table = "categories";

  parent = belongsTo(Category, { optional: true, counterCache: "childrenCount" });
  children = hasMany(Category, { foreignKey: "parentId" });
  parentByRef = belongsTo(Category, {
    foreignKey: "parentRef",
    optional: true,
    counterCache: "refsCount",
  });
}

describe("a counter cache on the records' own table", () => {
  let harness: Harness;
  const find = (id: number) => harness.connect().model(Category).find(id);
  const counts = async (column: string) =>
    (await harness.exec(`SELECT ${column} FROM categories ORDER BY id`)).map((row) =>
      Number(row[column]),
    );

  beforeAll(async () => {
    harness = await openHarness({ schema: "empty" });
    await harness.exec(
      "CREATE TABLE categories (id INTEGER NOT NULL PRIMARY KEY, parent_id INTEGER, parent_ref VARCHAR(20), children_count INTEGER NOT NULL, refs_count INTEGER NOT NULL)",
    );
    return () => harness.dispose();
  });

  beforeEach(async () => {
    await harness.exec("DELETE FROM categories");
    for (const row of [
      [1, null, null, 1, 1],
      [2, null, null, 0, 0],
      [3, 1, "1", 0, 0],
    ]) {
      await harness.exec(
        "INSERT INTO categories (id, parent_id, parent_ref, children_count, refs_count) VALUES (?, ?, ?, ?, ?)",
        row,
      );
    }
  });

  test("counts a created child in", async () => {
    await harness.connect().model(Category).create({ id: 4, parentId: 1 });

    expect(await counts("children_count")).toEqual([2, 0, 0, 0]);
  });

  test("counts a destroyed child out", async () => {
    await (await find(3)).destroyOrThrow();

    expect(await counts("children_count")).toEqual([0, 0]);
  });

  test("moves with a child given another parent", async () => {
    await (await find(3)).update({ parentId: 2 });

    expect(await counts("children_count")).toEqual([0, 1, 0]);
  });

  test("counts a child linked by text out of its parent", async () => {
    await (await find(3)).destroyOrThrow();

    expect(await counts("refs_count")).toEqual([0, 0]);
  });

  test("is reset to the children there are", async () => {
    await harness.exec("UPDATE categories SET children_count = 9");

    await withDatabase(harness.connect(), () => Category.resetCounters(1, "children"));

    expect(await counts("children_count")).toEqual([1, 9, 9]);
  });
});
