// An alias of what an association sets on its owner's records, a foreign key or a type: the owner's wins over it, as it does over the attribute's own name.
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { hasMany, hasOne, Model } from "../../packages/arbor/src/index.ts";
import { openHarness, type Harness } from "../support/harness.ts";

class Shop extends Model.define({
  id: { type: "integer", null: false },
}) {
  static table = "shops";

  items = hasMany(Item);
  sign = hasOne(Item);
  notes = hasMany(Note, { as: "subject" });
}

class Item extends Model.define({
  id: { type: "integer", null: false },
  shopId: "integer",
  name: "string",
  shop: { aliasOf: "shopId" },
  title: { aliasOf: "name" },
}) {
  static table = "items";
}

class Note extends Model.define({
  id: { type: "integer", null: false },
  subjectId: "integer",
  subjectType: "string",
  about: { aliasOf: "subjectId" },
  kind: { aliasOf: "subjectType" },
}) {
  static table = "notes";
}

describe("an alias of what an owner gives its records", () => {
  let harness: Harness;
  let connection: ReturnType<Harness["connect"]>;
  let shop: Shop;
  const items = () => connection.model(Item);
  const itemRows = async () =>
    (await harness.exec("SELECT name, shop_id FROM items ORDER BY name")).map(
      (row) => `${String(row["name"])} ${String(row["shop_id"])}`,
    );
  const noteRows = async () =>
    (await harness.exec("SELECT subject_type, subject_id FROM notes")).map(
      (row) => `${String(row["subject_type"])} ${String(row["subject_id"])}`,
    );

  beforeAll(async () => {
    harness = await openHarness({ schema: "empty" });
    connection = harness.connect();
    await harness.exec("CREATE TABLE shops (id INTEGER NOT NULL PRIMARY KEY)");
    await harness.exec(
      "CREATE TABLE items (id INTEGER NOT NULL PRIMARY KEY, shop_id INTEGER, name VARCHAR(20))",
    );
    await harness.exec(
      "CREATE TABLE notes (id INTEGER NOT NULL PRIMARY KEY, subject_id INTEGER, subject_type VARCHAR(20))",
    );
    return () => harness.dispose();
  });

  // Shop 1 has no items, and shop 2 has Pen.
  beforeEach(async () => {
    for (const table of ["shops", "items", "notes"]) await harness.exec(`DELETE FROM ${table}`);
    await harness.exec("INSERT INTO shops (id) VALUES (?)", [1]);
    await harness.exec("INSERT INTO items (id, shop_id, name) VALUES (?, ?, ?)", [60, 2, "Pen"]);
    shop = await connection.model(Shop).find(1);
  });

  describe("given to a record", () => {
    test("doesn't create it under another owner", async () => {
      await shop.items().create({ id: 1, name: "Ink", shop: 2 });

      expect(await itemRows()).toEqual(["Ink 1", "Pen 2"]);
    });

    test("doesn't build it under another owner", () => {
      expect(shop.items().build({ shop: 2 }).shopId).toBe(1);
    });

    test("doesn't insert it under another owner", async () => {
      await shop.items().insertAll([{ id: 1, name: "Ink", shop: 2 }]);

      expect(await itemRows()).toEqual(["Ink 1", "Pen 2"]);
    });

    test("doesn't create a hasOne's under another owner", async () => {
      await shop.sign.create({ id: 1, name: "Open", shop: 2 });

      expect(await itemRows()).toEqual(["Open 1", "Pen 2"]);
    });

    test("is ignored by a hasOne's build, even one that can't be cast", () => {
      expect(shop.sign.build({ shop: "another" as never }).shopId).toBe(1);
    });

    test("doesn't give a polymorphic one another owner", async () => {
      await shop.notes().create({ id: 1, kind: "Order", about: 2 });

      expect(await noteRows()).toEqual(["Shop 1"]);
    });
  });

  describe("in a condition", () => {
    test("doesn't create a record under another owner", async () => {
      await shop.items().where({ shop: 2 }).create({ id: 1, name: "Ink" });

      expect(await itemRows()).toEqual(["Ink 1", "Pen 2"]);
    });

    test("merged in, doesn't create a record under another owner", async () => {
      await shop
        .items()
        .merge(items().where({ shop: 2 }))
        .create({ id: 1, name: "Ink" });

      expect(await itemRows()).toEqual(["Ink 1", "Pen 2"]);
    });

    test("of a finder that creates, doesn't create a record under another owner", async () => {
      await shop.items().where({ shop: 2 }).findOrCreateBy({ id: 1, name: "Ink" });

      expect(await itemRows()).toEqual(["Ink 1", "Pen 2"]);
    });

    test("doesn't insert a row under another owner", async () => {
      await shop.items().where({ shop: 2 }).insert({ id: 1, name: "Ink" });

      expect(await itemRows()).toEqual(["Ink 1", "Pen 2"]);
    });

    test("doesn't let an upsert update another owner's row", async () => {
      await shop.items().where({ shop: 2 }).upsert({ id: 60, name: "Taken" });

      expect(await itemRows()).toEqual(["Pen 2"]);
    });

    test("doesn't give a polymorphic record another owner", async () => {
      await shop.notes().where({ kind: "Order", about: 2 }).create({ id: 1 });

      expect(await noteRows()).toEqual(["Shop 1"]);
    });
  });

  describe("in createWith", () => {
    test("doesn't create a record under another owner", async () => {
      await shop.items().createWith({ shop: 2 }).create({ id: 1, name: "Ink" });

      expect(await itemRows()).toEqual(["Ink 1", "Pen 2"]);
    });

    test("doesn't insert a row under another owner", async () => {
      await shop.items().createWith({ shop: 2 }).insert({ id: 1, name: "Ink" });

      expect(await itemRows()).toEqual(["Ink 1", "Pen 2"]);
    });

    test("doesn't let an upsert update another owner's row", async () => {
      await shop.items().createWith({ shop: 2 }).upsert({ id: 60, name: "Taken" });

      expect(await itemRows()).toEqual(["Pen 2"]);
    });
  });

  describe("beside the attribute's own name, when making a record", () => {
    test("gives it the value given, over a condition's", async () => {
      await items().where({ title: "Ink" }).create({ id: 1, name: "Nib" });
      await items().where({ name: "Ink" }).create({ id: 2, title: "Quill" });

      expect(await itemRows()).toEqual(["Nib null", "Pen 2", "Quill null"]);
    });

    test("gives it the value given, over createWith's", async () => {
      await items().createWith({ title: "Ink" }).create({ id: 1, name: "Nib" });
      await items().createWith({ name: "Ink" }).create({ id: 2, title: "Quill" });

      expect(await itemRows()).toEqual(["Nib null", "Pen 2", "Quill null"]);
    });

    test("gives it createWith's value, over a condition's", async () => {
      await items().where({ name: "Ink" }).createWith({ title: "Nib" }).create({ id: 1 });

      expect(await itemRows()).toEqual(["Nib null", "Pen 2"]);
    });

    test("gives it the last of createWith's, when it's called twice", async () => {
      await items().createWith({ title: "Ink" }).createWith({ name: "Nib" }).insert({ id: 1 });

      expect(await itemRows()).toEqual(["Nib null", "Pen 2"]);
    });
  });
});
