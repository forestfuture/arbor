// What writing a record does across associations that link by several attributes (#1011): saving, clearing, destroying, touching and counting.
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import {
  belongsTo,
  hasMany,
  hasOne,
  InvalidModel,
  Model,
  withDatabase,
} from "../../packages/arbor/src/index.ts";
import { openHarness, type Harness } from "../support/harness.ts";
import {
  clearLinkTables,
  createLinkTables,
  LineItem,
  lineItemRows,
  Order,
  orderCounts,
  Product,
  seedLinks,
} from "../support/composite-links.ts";

const byOrder = { foreignKey: ["shopId", "orderId"] } as const;

class NullifyingOrder extends Order {
  override lineItems = hasMany(LineItem, { ...byOrder, dependent: "nullify" });
}

class DeletingOrder extends Order {
  override lineItems = hasMany(LineItem, { ...byOrder, dependent: "deleteAll" });
}

class DestroyingOrder extends Order {
  override lineItems = hasMany(LineItem, { ...byOrder, dependent: "destroy" });
}

class RestrictingOrder extends Order {
  override lineItems = hasMany(LineItem, { ...byOrder, dependent: "restrictWithError" });
}

// Its belongsTo keeps a count on its order, and touches it.
class CountedItem extends LineItem {
  override order = belongsTo(CountingOrder, {
    ...byOrder,
    optional: true,
    counterCache: "itemsCount",
    touch: true,
  });
}

class CountingOrder extends Order {
  override lineItems = hasMany(CountedItem, { ...byOrder, counterCache: "itemsCount" });
}

// Its key is its order's, with a position in it, so leaving the order would leave it no key.
class Step extends Model.define({
  shopId: { type: "integer", null: false },
  orderId: { type: "integer", null: false },
  position: { type: "integer", null: false },
}) {
  static table = "steps";
  static primaryKey = ["shopId", "orderId", "position"] as const;

  order = belongsTo(Order, byOrder);
}

// Its item must have a product, which it links to by the order's shop too.
class StockedItem extends LineItem {
  override product = belongsTo(Product, { foreignKey: ["shopId", "productCode"] });
}

class StockedOrder extends Order {
  override lineItems = hasMany(StockedItem, byOrder);
}

describe("writing across a link of several attributes", () => {
  let harness: Harness;
  let connection: ReturnType<Harness["connect"]>;
  // One connection for a test's records, which are only saved together on the same one.
  const db = () => connection;
  const itemNamed = (name: string) => db().model(LineItem).findByOrThrow({ name });
  const touched = async () =>
    (
      await harness.exec(
        "SELECT shop_id, id FROM orders WHERE updated_at IS NOT NULL ORDER BY shop_id, id",
      )
    ).map((row) => `${Number(row["shop_id"])}:${Number(row["id"])}`);

  beforeAll(async () => {
    harness = await openHarness({ schema: "empty" });
    connection = harness.connect();
    await createLinkTables(harness);
    await harness.exec(
      "CREATE TABLE steps (shop_id INTEGER NOT NULL, order_id INTEGER NOT NULL, position INTEGER NOT NULL, PRIMARY KEY (shop_id, order_id, position))",
    );
    return () => harness.dispose();
  });

  beforeEach(async () => {
    await clearLinkTables(harness);
    await harness.exec("DELETE FROM steps");
    await seedLinks(harness);
  });

  describe("saving", () => {
    test("a new owner gives its built records every attribute of its key", async () => {
      const order = db().model(Order).build({ shopId: 2, id: 7 });
      order.lineItems().build({ name: "Cap" });

      await order.saveOrThrow();

      expect(await lineItemRows(harness)).toContain("Cap 2:7");
    });

    test("a record built for a new owner has what the owner has of its key", () => {
      const order = db().model(Order).build({ shopId: 2 });

      const item = order.lineItems().build({ name: "Cap" });

      expect([item.shopId, item.orderId]).toEqual([2, null]);
    });

    test("a new owner saves a record whose other link shares its shop", async () => {
      const order = db().model(StockedOrder).build({ shopId: 2, id: 7 });
      order.lineItems().build({ name: "Cap", productCode: "a" });

      await order.saveOrThrow();

      expect(await lineItemRows(harness)).toContain("Cap 2:7");
    });

    test("a record saves the new owner it points at first", async () => {
      const item = await itemNamed("Loose");
      item.order.build({ shopId: 1, id: 8 });

      await item.saveOrThrow();

      expect(await lineItemRows(harness)).toContain("Loose 1:8");
      expect(await orderCounts(harness)).toContain("1:8 0");
    });
  });

  describe("clearing", () => {
    test("a belongsTo set to null keeps the attributes that can't be null", async () => {
      const item = await itemNamed("Ink");

      item.order.set(null);
      await item.saveOrThrow();

      expect([item.shopId, item.orderId]).toEqual([1, null]);
      expect(await item.order()).toBeNull();
      expect(await lineItemRows(harness)).toContain("Ink 1:none");
    });

    test("a record deleted from a hasMany leaves its owner, not its shop", async () => {
      const order = await db().model(Order).find([1, 1]);

      await order.lineItems().delete(await itemNamed("Ink"));

      expect(await lineItemRows(harness)).toEqual([
        "Ink 1:none",
        "Loose 1:none",
        "Nib 1:1",
        "Pen 2:1",
      ]);
    });

    test("a hasMany's deleteAll clears only its owner's records", async () => {
      const order = await db().model(Order).find([1, 1]);

      await order.lineItems().deleteAll();

      expect(await lineItemRows(harness)).toEqual([
        "Ink 1:none",
        "Loose 1:none",
        "Nib 1:none",
        "Pen 2:1",
      ]);
    });

    test("a replaced hasOne record leaves its owner", async () => {
      const order = await db().model(Order).find([2, 1]);

      await order.firstItem.set(await itemNamed("Loose"));

      expect(await lineItemRows(harness)).toEqual([
        "Ink 1:1",
        "Loose 2:1",
        "Nib 1:1",
        "Pen 2:none",
      ]);
    });

    test("is refused when every attribute is part of the record's own key", async () => {
      const step = await db().model(Step).create({ shopId: 1, orderId: 1, position: 1 });

      expect(() => step.order.set(null)).toThrow(
        new InvalidModel(
          "Step.order can't be cleared: Step's shopId, orderId are each NOT NULL or part of its primary key; let one be null",
        ),
      );
      expect([step.shopId, step.orderId]).toEqual([1, 1]);
      expect((await step.order())?.id).toBe(1);
    });
  });

  describe("destroying the owner", () => {
    test("nullifies its records with dependent: nullify", async () => {
      await (await db().model(NullifyingOrder).find([1, 1])).destroyOrThrow();

      expect(await lineItemRows(harness)).toEqual([
        "Ink 1:none",
        "Loose 1:none",
        "Nib 1:none",
        "Pen 2:1",
      ]);
    });

    test("deletes its records with dependent: deleteAll", async () => {
      await (await db().model(DeletingOrder).find([1, 1])).destroyOrThrow();

      expect(await lineItemRows(harness)).toEqual(["Loose 1:none", "Pen 2:1"]);
    });

    test("destroys its records with dependent: destroy", async () => {
      await (await db().model(DestroyingOrder).find([2, 1])).destroyOrThrow();

      expect(await lineItemRows(harness)).toEqual(["Ink 1:1", "Loose 1:none", "Nib 1:1"]);
    });

    test("is refused only by its own records with dependent: restrictWithError", async () => {
      expect(await (await db().model(RestrictingOrder).find([2, 1])).destroy()).toBe(false);
      expect(await (await db().model(RestrictingOrder).find([2, 2])).destroy()).not.toBe(false);
    });

    test("destroys the saved key's records when one attribute has an unsaved change", async () => {
      const order = await db().model(DestroyingOrder).find([1, 1]);
      order.shopId = 2;

      await order.destroyOrThrow();

      expect(await lineItemRows(harness)).toEqual(["Loose 1:none", "Pen 2:1"]);
    });
  });

  describe("a counter cache", () => {
    const order = (shopId: number, id: number) => db().model(CountingOrder).find([shopId, id]);

    test("counts a record in on the one order it links to", async () => {
      await (await order(2, 1)).lineItems().create({ name: "Cap" });

      expect(await orderCounts(harness)).toEqual(["1:1 0", "1:2 0", "2:1 1", "2:2 0"]);
    });

    test("moves with a record given another shop's order", async () => {
      await resetCounts();
      const item = await db().model(CountedItem).findByOrThrow({ name: "Ink" });

      item.order.set(await order(2, 1));
      await item.saveOrThrow();

      expect(await orderCounts(harness)).toEqual(["1:1 1", "1:2 0", "2:1 2", "2:2 0"]);
    });

    test("moves when one attribute of the key changes", async () => {
      await resetCounts();
      const item = await db().model(CountedItem).findByOrThrow({ name: "Ink" });

      await item.update({ shopId: 2 });

      expect(await orderCounts(harness)).toEqual(["1:1 1", "1:2 0", "2:1 2", "2:2 0"]);
    });

    test("counts a destroyed record out", async () => {
      await resetCounts();

      await (await db().model(CountedItem).findByOrThrow({ name: "Ink" })).destroyOrThrow();

      expect(await orderCounts(harness)).toEqual(["1:1 1", "1:2 0", "2:1 1", "2:2 0"]);
    });

    test("counts out the records a hasMany's deleteAll removes", async () => {
      await resetCounts();

      await (await order(1, 1)).lineItems().deleteAll();

      expect(await orderCounts(harness)).toEqual(["1:1 0", "1:2 0", "2:1 1", "2:2 0"]);
    });

    /** Sets the seeded orders' counts to their rows. */
    async function resetCounts(): Promise<void> {
      await withDatabase(db(), () => CountingOrder.resetCounters([1, 1], "lineItems"));
      await withDatabase(db(), () => CountingOrder.resetCounters([2, 1], "lineItems"));
    }
  });

  describe("touch", () => {
    test("touches the one order a saved record links to", async () => {
      const item = await db().model(CountedItem).findByOrThrow({ name: "Pen" });

      await item.update({ name: "Quill" });

      expect(await touched()).toEqual(["2:1"]);
    });

    test("touches both orders when a record moves", async () => {
      const item = await db().model(CountedItem).findByOrThrow({ name: "Pen" });

      await item.update({ shopId: 1 });

      expect(await touched()).toEqual(["1:1", "2:1"]);
    });

    test("touches nothing for a record whose key is null in part", async () => {
      const item = await db().model(CountedItem).findByOrThrow({ name: "Loose" });

      await item.update({ name: "Free" });

      expect(await touched()).toEqual([]);
    });
  });

  test("creating a hasOne's record deletes the one it replaces", async () => {
    class SingleOrder extends Order {
      override firstItem = hasOne(LineItem, { ...byOrder, dependent: "delete" });
    }
    const order = await db().model(SingleOrder).find([2, 1]);

    await order.firstItem.create({ name: "Cap" });

    expect(await lineItemRows(harness)).toEqual(["Cap 2:1", "Ink 1:1", "Loose 1:none", "Nib 1:1"]);
  });
});
