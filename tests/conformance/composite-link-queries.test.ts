// Queries across associations that link by several attributes (#1011): preloads, joins, conditions and associations through others.
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { openHarness, type Harness } from "../support/harness.ts";
import {
  clearLinkTables,
  createLinkTables,
  LineItem,
  lineItemRows,
  Order,
  Product,
  seedLinks,
} from "../support/composite-links.ts";

describe("across a link of several attributes", () => {
  let harness: Harness;
  let connection: ReturnType<Harness["connect"]>;
  // One connection for a test's records, which are only saved together on the same one.
  const db = () => connection;
  const names = (items: readonly LineItem[]) => items.map(({ name }) => name).sort();
  const keys = (orders: readonly Order[]) => orders.map(({ shopId, id }) => `${shopId}:${id}`);
  const titles = (products: readonly Product[]) => products.map(({ title }) => title).sort();
  const inOrder = () => db().model(Order).order({ shopId: "asc", id: "asc" });

  beforeAll(async () => {
    harness = await openHarness({ schema: "empty" });
    connection = harness.connect();
    await createLinkTables(harness);
    return () => harness.dispose();
  });

  beforeEach(async () => {
    await clearLinkTables(harness);
    await seedLinks(harness);
  });

  describe("includes", () => {
    test("gives each owner only the records every attribute links", async () => {
      const orders = await inOrder().includes("lineItems").toArray();

      expect(orders.map((order) => names(order.loaded("lineItems")))).toEqual([
        ["Ink", "Nib"],
        [],
        ["Pen"],
        [],
      ]);
    });

    test("gives each record its owner, and null when an attribute is null", async () => {
      const items = await db().model(LineItem).includes("order").order({ name: "asc" }).toArray();

      const owners = items.map((item) => {
        const order = item.loaded("order");
        return [item.name, order === null ? null : `${order.shopId}:${order.id}`];
      });
      expect(owners).toEqual([
        ["Ink", "1:1"],
        ["Loose", null],
        ["Nib", "1:1"],
        ["Pen", "2:1"],
      ]);
    });

    test("points each record back at its owner", async () => {
      const order = await db().model(Order).includes("lineItems").find([1, 1]);

      const [item] = order.loaded("lineItems");

      expect(item?.loaded("order")).toBe(order);
    });

    test("gives a page of owners their records", async () => {
      const orders = await inOrder().offset(2).limit(1).includes("lineItems").toArray();

      expect(orders.map((order) => names(order.loaded("lineItems")))).toEqual([["Pen"]]);
    });

    test("loads the attributes a select leaves out", async () => {
      const items = await db()
        .model(LineItem)
        .where({ name: "Pen" })
        .select("name")
        .includes("order")
        .toArray();

      expect(items[0]?.loaded("order")?.shopId).toBe(2);
    });

    test("nests under another", async () => {
      const order = await db().model(Order).includes({ lineItems: "product" }).find([2, 1]);

      expect(order.loaded("lineItems").map((item) => item.loaded("product")?.title)).toEqual([
        "Pen 2",
      ]);
    });
  });

  describe("joins", () => {
    test("keeps the owners with a record every attribute links", async () => {
      const orders = await inOrder().joins("lineItems").distinct().toArray();

      expect(keys(orders)).toEqual(["1:1", "2:1"]);
    });

    test("takes conditions on the joined records", async () => {
      const orders = await inOrder()
        .joins("lineItems")
        .where({ lineItems: { name: "Pen" } })
        .toArray();

      expect(keys(orders)).toEqual(["2:1"]);
    });
  });

  test("whereMissing finds the owners no record links to", async () => {
    expect(keys(await inOrder().whereMissing("lineItems").toArray())).toEqual(["1:2", "2:2"]);
  });

  test("whereMissing finds a record whose key is null in part", async () => {
    const items = await db().model(LineItem).whereMissing("order").toArray();

    expect(names(items)).toEqual(["Loose"]);
  });

  test("whereAssociated finds the records linked to an owner", async () => {
    const items = await db().model(LineItem).whereAssociated("order").toArray();

    expect(names(items)).toEqual(["Ink", "Nib", "Pen"]);
  });

  describe("an association through another", () => {
    test("reads the records both links reach", async () => {
      const order = await db().model(Order).find([2, 1]);

      expect(titles(await order.products().toArray())).toEqual(["Pen 2"]);
    });

    test("is preloaded", async () => {
      const orders = await inOrder().includes("products").toArray();

      expect(orders.map((order) => titles(order.loaded("products")))).toEqual([
        ["Ink 1", "Nib 1"],
        [],
        ["Pen 2"],
        [],
      ]);
    });

    test("is joined", async () => {
      const orders = await inOrder()
        .joins("products")
        .where({ products: { title: "Pen 2" } })
        .toArray();

      expect(keys(orders)).toEqual(["2:1"]);
    });

    test("gives a pushed record a join row with both keys", async () => {
      const order = await db().model(Order).find([1, 2]);

      await order.products().push(await db().model(Product).find([1, "b"]));

      expect(await lineItemRows(harness)).toContain("New 1:2");
      expect(titles(await (await db().model(Order).find([1, 2])).products().toArray())).toEqual([
        "Nib 1",
      ]);
    });

    test("removes only the join rows of the record given", async () => {
      const order = await db().model(Order).find([1, 1]);

      await order.products().delete(await db().model(Product).find([1, "a"]));

      expect(await lineItemRows(harness)).toEqual(["Loose 1:none", "Nib 1:1", "Pen 2:1"]);
    });

    test("removes every join row of its owner", async () => {
      const order = await db().model(Order).find([1, 1]);

      await order.products().deleteAll();

      expect(await lineItemRows(harness)).toEqual(["Loose 1:none", "Pen 2:1"]);
    });

    test("reads a hasOne's record", async () => {
      const order = await db().model(Order).find([1, 1]);

      expect((await order.firstProduct())?.title).toBe("Ink 1");
    });

    test("sets a hasOne's record", async () => {
      const order = await db().model(Order).find([1, 1]);

      await order.firstProduct.set(await db().model(Product).find([1, "b"]));

      const again = await db().model(Order).find([1, 1]);
      expect((await again.firstProduct())?.title).toBe("Nib 1");
    });
  });
});
