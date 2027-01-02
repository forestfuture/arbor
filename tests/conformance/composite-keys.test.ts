// Models whose primary key spans several attributes (#650), on every adapter.
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import {
  InvalidModel,
  MissingAttribute,
  Model,
  RecordNotFound,
  gt,
  startsWith,
} from "../../packages/arbor/src/index.ts";
import type { QueryEvent } from "../../packages/arbor/src/executor.ts";
import {
  createCompositeTables,
  Order,
  orderRows,
  seedOrders,
} from "../support/composite-orders.ts";
import { openHarness, type Harness } from "../support/harness.ts";

describe("a composite primary key", () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await openHarness({ schema: "empty" });
    await createCompositeTables(harness);
    return () => harness.dispose();
  });

  const events: QueryEvent[] = [];
  const orders = () => harness.connect({ onQuery: (event) => events.push(event) }).model(Order);
  const rows = () => orderRows(harness);

  beforeEach(async () => {
    await seedOrders(harness);
    events.length = 0;
  });

  describe("find with one key", () => {
    test("resolves to the record with every value of it", async () => {
      const order = await orders().find([2, 1]);

      expect(order.attributes()).toEqual({ shopId: 2, id: 1, status: "sent", itemCount: 0 });
    });

    test("casts each value to its attribute's type", async () => {
      const order = await orders().find(["2", "1"]);

      expect(order.status).toBe("sent");
    });

    test("throws RecordNotFound, naming each attribute, for a key no row has", async () => {
      await expect(orders().find([2, 9])).rejects.toThrow(
        new RecordNotFound("Order with shopId 2 and id 9 not found"),
      );
    });

    test.each([
      ["a value alone", [1]],
      ["its values as arguments", [1, 2]],
      ["too few values", [[1]]],
      ["too many values", [[1, 2, 3]]],
      ["a value beside a key", [[1, [1, 2]]]],
      ["a comparison among its values", [[1, gt(0)]]],
      ["a text match among its values", [[1, startsWith("2")]]],
    ])("refuses %s, before any query", async (_shape, args) => {
      const relation = orders() as unknown as { find(...args: unknown[]): Promise<unknown> };

      await expect(relation.find(...args)).rejects.toThrow(
        new TypeError(
          "find() takes Order's primary key as a list of its values, [shopId, id], or several of them",
        ),
      );
      expect(events).toEqual([]);
    });
  });

  describe("a record", () => {
    test("is created with the key it's given", async () => {
      const order = await orders().createOrThrow({ shopId: 3, id: 1, status: "paid" });

      expect(order.attributes()).toEqual({ shopId: 3, id: 1, status: "paid", itemCount: 0 });
      expect(await rows()).toHaveLength(5);
    });

    test("has only the id column as its id", async () => {
      const order = await orders().find([2, 1]);

      expect(order.id).toBe(1);
    });

    test("updates its own row, and none that shares a part of its key", async () => {
      const order = await orders().find([1, 1]);

      await order.update({ status: "paid" });

      expect(await rows()).toEqual(["1:1 paid", "1:2 paid", "2:1 sent", "2:2 open"]);
    });

    test("moves its row when a part of its key changes", async () => {
      const order = await orders().find([1, 1]);

      await order.update({ shopId: 3 });

      expect(await rows()).toEqual(["1:2 paid", "2:1 sent", "2:2 open", "3:1 open"]);
    });

    test("writes its columns on its own row", async () => {
      const order = await orders().find([2, 2]);

      await order.incrementColumn("itemCount", 3);

      const counted = await harness.exec("SELECT shop_id, id FROM orders WHERE item_count = 3");
      expect(counted.map((row) => [Number(row["shop_id"]), Number(row["id"])])).toEqual([[2, 2]]);
    });

    test("reloads its own row", async () => {
      const order = await orders().find([1, 2]);
      await harness.exec("UPDATE orders SET status = 'sent' WHERE shop_id = 1 AND id = 2");

      await order.reload();

      expect(order.status).toBe("sent");
    });

    test("isn't found by reload once its row is gone", async () => {
      const order = await orders().find([1, 2]);
      await harness.reset("orders");

      await expect(order.reload()).rejects.toThrow(
        new RecordNotFound("Order with shopId 1 and id 2 not found"),
      );
    });

    test("destroys its own row", async () => {
      const order = await orders().find([2, 1]);

      await order.destroy();

      expect(await rows()).toEqual(["1:1 open", "1:2 paid", "2:2 open"]);
    });

    test("keeps its whole key when select() leaves it out", async () => {
      const [order] = await orders().where({ status: "paid" }).select("status").toArray();

      await order!.update({ status: "sent" });

      expect(await rows()).toEqual(["1:1 open", "1:2 sent", "2:1 sent", "2:2 open"]);
    });

    test("can't be written with only a part of its key loaded", async () => {
      const [order] = await orders().where({ status: "paid" }).select("id").distinct().toArray();

      await expect(order!.reload()).rejects.toThrow(MissingAttribute);
    });
  });

  // Unique within the statuses, whatever the shop: only the record's own row is left out.
  describe("a uniqueness validation", () => {
    class UniqueOrder extends Order {
      static {
        this.validates("status", { uniqueness: true });
      }
    }
    const unique = () => harness.connect().model(UniqueOrder);

    test("leaves out the record's own row", async () => {
      const order = await unique().find([2, 1]);

      expect(await order.isValid()).toBe(true);
    });

    test("finds a row that shares a part of the record's key", async () => {
      const order = await unique().find([1, 1]);

      expect(await order.isValid()).toBe(false);
    });
  });
});

describe("declaring a composite primary key", () => {
  const attributes = { shopId: "integer", id: "integer" } as const;

  test.each([
    ["no attributes", []],
    ["one attribute", ["id"]],
    ["an attribute twice", ["id", "id"]],
  ])("refuses %s", (_case, primaryKey) => {
    class Invoice extends Model.define(attributes) {
      static primaryKey = primaryKey;
    }

    expect(() => Invoice.all()).toThrow(
      new InvalidModel(
        `Invoice's primaryKey [${primaryKey.join(", ")}] must list two or more attributes, each once; give a key of one attribute as its name`,
      ),
    );
  });

  test("refuses a name that isn't an attribute", () => {
    class Invoice extends Model.define(attributes) {
      static primaryKey = ["shopId", "number"];
    }

    expect(() => Invoice.all()).toThrow(`Invoice's primaryKey "number" isn't a declared attribute`);
  });
});
