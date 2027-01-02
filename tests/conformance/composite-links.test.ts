// Associations that link records by several attributes (#1011): an order and its line items, by the shop and the order's number in it.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { openHarness, type Harness } from "../support/harness.ts";
import {
  clearLinkTables,
  createLinkTables,
  LineItem,
  lineItemRows,
  Order,
  seedLinks,
} from "../support/composite-links.ts";

describe("an association linked by several attributes", () => {
  let harness: Harness;
  let connection: ReturnType<Harness["connect"]>;
  // One connection for a test's records, which are only saved together on the same one.
  const db = () => connection;
  const names = (items: readonly LineItem[]) => items.map(({ name }) => name).sort();

  beforeAll(async () => {
    harness = await openHarness({ schema: "empty" });
    connection = harness.connect();
    await createLinkTables(harness);
  });

  afterAll(() => harness.dispose());

  beforeEach(async () => {
    await clearLinkTables(harness);
    await seedLinks(harness);
  });

  describe("a belongsTo", () => {
    test("reads the record every attribute names", async () => {
      const item = await db().model(LineItem).findByOrThrow({ name: "Pen" });

      const order = await item.order();

      expect([order?.shopId, order?.id]).toEqual([2, 1]);
    });

    test("finds nothing when one of its attributes is null", async () => {
      const item = await db().model(LineItem).findByOrThrow({ name: "Loose" });

      expect(item.shopId).toBe(1);
      expect(await item.order()).toBeNull();
    });

    test("keeps the record it read until one of its attributes changes", async () => {
      const item = await db().model(LineItem).findByOrThrow({ name: "Pen" });
      const order = await item.order();

      expect(await item.order()).toBe(order);

      item.shopId = 1;

      const moved = await item.order();
      expect([moved?.shopId, moved?.id]).toEqual([1, 1]);
    });

    test("set writes every attribute of the record's key", async () => {
      const item = await db().model(LineItem).findByOrThrow({ name: "Ink" });
      const order = await db().model(Order).find([2, 1]);

      item.order.set(order);
      await item.saveOrThrow();

      expect([item.shopId, item.orderId]).toEqual([2, 1]);
      expect(await item.order()).toBe(order);
      expect(await lineItemRows(harness)).toContain("Ink 2:1");
    });

    test("create points the owner at the new record", async () => {
      const item = await db().model(LineItem).findByOrThrow({ name: "Loose" });

      const order = await item.order.create({ shopId: 2, id: 9 });
      await item.saveOrThrow();

      expect(await item.order()).toBe(order);
      expect(await lineItemRows(harness)).toContain("Loose 2:9");
    });
  });

  describe("a hasMany", () => {
    test("reads only the records every attribute links", async () => {
      const order = await db().model(Order).find([1, 1]);

      expect(names(await order.lineItems().toArray())).toEqual(["Ink", "Nib"]);
    });

    test("is narrowed without leaving its owner", async () => {
      const order = await db().model(Order).find([1, 1]);

      const found = await order.lineItems().unscope("where").toArray();

      expect(names(found)).toEqual(["Ink", "Nib"]);
    });

    test("builds a record with every attribute of its owner's key", async () => {
      const order = await db().model(Order).find([2, 1]);

      const item = order.lineItems().build({ name: "Cap", shopId: 1, orderId: 2 });

      expect([item.shopId, item.orderId]).toEqual([2, 1]);
    });

    test("creates a record linked to its owner", async () => {
      const order = await db().model(Order).find([2, 1]);

      const item = await order.lineItems().create({ name: "Cap" });

      expect(await item.order()).toBe(order);
      expect(await lineItemRows(harness)).toContain("Cap 2:1");
    });

    test("inserts rows linked to its owner", async () => {
      const order = await db().model(Order).find([2, 1]);

      await order.lineItems().insertAll([{ id: 90, name: "Cap" }]);

      expect(await lineItemRows(harness)).toContain("Cap 2:1");
    });

    test("pushes a record over from another owner", async () => {
      const order = await db().model(Order).find([2, 1]);
      const ink = await db().model(LineItem).findByOrThrow({ name: "Ink" });

      await order.lineItems().push(ink);

      expect(await lineItemRows(harness)).toContain("Ink 2:1");
    });
  });

  describe("a hasOne", () => {
    test("reads the first record every attribute links", async () => {
      const order = await db().model(Order).find([2, 1]);

      expect((await order.firstItem())?.name).toBe("Pen");
    });

    test("creates a record linked to its owner", async () => {
      const order = await db().model(Order).find([1, 2]);

      await order.firstItem.create({ name: "Cap" });

      expect(await lineItemRows(harness)).toContain("Cap 1:2");
    });
  });
});
