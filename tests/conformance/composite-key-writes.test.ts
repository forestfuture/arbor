// Writes of several rows, and writes by key, for a composite primary key (#650).
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { belongsTo, Model, RecordNotFound, withDatabase } from "../../packages/arbor/src/index.ts";
import {
  createCompositeTables,
  keyOf,
  Order,
  orderRows,
  seedOrders,
} from "../support/composite-orders.ts";
import { openHarness, type Harness } from "../support/harness.ts";

const destroyed: string[] = [];

class AuditedOrder extends Order {
  static {
    this.afterDestroy((order) => destroyed.push(keyOf(order)));
  }
}

class Status extends Model.define({
  id: { type: "string", null: false },
  isFinal: { type: "boolean", null: false },
}) {
  static table = "statuses";
}

// An order belongs to the status it names, a key of one attribute, so a query can join it.
class StagedOrder extends Order {
  stage = belongsTo(Status, { foreignKey: "status" });
}

describe("with a composite primary key", () => {
  let harness: Harness;
  const orders = () => harness.connect().model(Order);
  const rows = () => orderRows(harness);
  const inDatabase = <T>(run: () => Promise<T>) => withDatabase(harness.connect(), run);

  beforeAll(async () => {
    harness = await openHarness({ schema: "empty" });
    await createCompositeTables(harness);
    return () => harness.dispose();
  });

  beforeEach(async () => {
    await seedOrders(harness);
    destroyed.length = 0;
  });

  describe("destroy by key", () => {
    test("destroys the one record, running its callbacks", async () => {
      const order = await inDatabase(() => AuditedOrder.destroy([1, 2]));

      expect(keyOf(order)).toBe("1:2");
      expect(destroyed).toEqual(["1:2"]);
      expect(await rows()).toEqual(["1:1 open", "2:1 sent", "2:2 open"]);
    });

    test("destroys several records", async () => {
      await inDatabase(() =>
        AuditedOrder.destroy([
          [1, 2],
          [2, 1],
        ]),
      );

      expect(await rows()).toEqual(["1:1 open", "2:2 open"]);
    });

    test("destroys none when one is missing", async () => {
      await expect(
        inDatabase(() =>
          AuditedOrder.destroy([
            [1, 2],
            [3, 1],
          ]),
        ),
      ).rejects.toThrow(RecordNotFound);

      expect(await rows()).toHaveLength(4);
    });
  });

  describe("delete by key", () => {
    test("deletes the one row", async () => {
      expect(await inDatabase(() => Order.delete([2, 1]))).toBe(1);
      expect(await rows()).toEqual(["1:1 open", "1:2 paid", "2:2 open"]);
    });

    test("deletes several rows, and none that share a part of a key", async () => {
      const deleted = await inDatabase(() =>
        Order.delete([
          [1, 1],
          [2, 2],
          [3, 3],
        ]),
      );

      expect(deleted).toBe(2);
      expect(await rows()).toEqual(["1:2 paid", "2:1 sent"]);
    });

    test("refuses a value alone, deleting nothing", async () => {
      await expect(inDatabase(() => Order.delete(1 as never))).rejects.toThrow(
        "delete() takes Order's primary key as a list of its values, [shopId, id], or several of them",
      );
      expect(await rows()).toHaveLength(4);
    });
  });

  describe("the counter statics", () => {
    const counts = async () =>
      (await harness.exec("SELECT item_count FROM orders ORDER BY shop_id, id")).map((row) =>
        Number(row["item_count"]),
      );

    test("change one row by its key", async () => {
      await inDatabase(() => Order.incrementCounter("itemCount", [1, 2]));

      expect(await counts()).toEqual([0, 1, 0, 0]);
    });

    test("change several rows by their keys", async () => {
      await inDatabase(() =>
        Order.updateCounters(
          [
            [1, 1],
            [2, 2],
          ],
          { itemCount: 3 },
        ),
      );

      expect(await counts()).toEqual([3, 0, 0, 3]);
    });
  });

  describe("a bulk write", () => {
    test("with a limit changes only the rows it picks", async () => {
      const changed = await orders()
        .order({ id: "desc", shopId: "desc" })
        .limit(1)
        .updateAll({ status: "late" });

      expect(changed).toBe(1);
      expect(await rows()).toEqual(["1:1 open", "1:2 paid", "2:1 sent", "2:2 late"]);
    });

    test("with a limit deletes only the rows it picks", async () => {
      await orders().order({ shopId: "asc", id: "asc" }).offset(1).limit(2).deleteAll();

      expect(await rows()).toEqual(["1:1 open", "2:2 open"]);
    });

    test("through a join changes only the rows it finds", async () => {
      const db = harness.connect();
      await harness.exec("DELETE FROM statuses");
      await db.model(Status).insertAll([
        { id: "open", isFinal: false },
        { id: "sent", isFinal: true },
      ]);
      const final = db.model(Status).where({ isFinal: true });

      await db.model(StagedOrder).joins("stage").merge(final).updateAll({ itemCount: 7 });

      expect(await orders().where({ itemCount: 7 }).ids()).toEqual([[2, 1]]);
    });

    test("destroyAll destroys the records it finds", async () => {
      await orders().where({ status: "open" }).destroyAll();

      expect(await rows()).toEqual(["1:2 paid", "2:1 sent"]);
    });
  });

  describe("a bulk insert", () => {
    test("returns each row's whole key when returning is left out", async () => {
      const result = await orders().insertAll([
        { shopId: 3, id: 1, status: "open", itemCount: 0 },
        { shopId: 3, id: 2, status: "open", itemCount: 0 },
      ]);

      expect(result.rows).toEqual([
        { shopId: 3, id: 1 },
        { shopId: 3, id: 2 },
      ]);
    });

    test("skips only a row whose whole key is taken", async () => {
      await orders().insertAll(
        [
          { shopId: 1, id: 1, status: "late", itemCount: 0 },
          { shopId: 1, id: 3, status: "late", itemCount: 0 },
        ],
        { onDuplicate: "skip", returning: false },
      );

      expect(await rows()).toContain("1:3 late");
      expect(await rows()).toContain("1:1 open");
    });
  });

  describe("an upsert", () => {
    test("updates the row with its whole key, and inserts any other", async () => {
      await orders().upsertAll([
        { shopId: 1, id: 1, status: "late", itemCount: 0 },
        { shopId: 3, id: 1, status: "late", itemCount: 0 },
      ]);

      expect(await rows()).toEqual(["1:1 late", "1:2 paid", "2:1 sent", "2:2 open", "3:1 late"]);
    });

    test("takes the key's attributes as uniqueBy, in any order", async () => {
      await orders().upsertAll([{ shopId: 2, id: 2, status: "late", itemCount: 0 }], {
        uniqueBy: ["id", "shopId"],
      });

      expect(await rows()).toContain("2:2 late");
    });

    test("can't update an attribute of the key", async () => {
      await expect(
        orders().upsertAll([{ shopId: 2, id: 2, status: "late", itemCount: 0 }], {
          updateOnly: ["shopId"],
        }),
      ).rejects.toThrow("upsertAll() updateOnly can't name shopId, which uniqueBy matches on");
      await expect(
        orders().upsertAll([{ shopId: 2, id: 2, status: "late", itemCount: 0 }], {
          uniqueBy: "status",
          updateOnly: ["shopId"],
        }),
      ).rejects.toThrow("upsertAll() updateOnly can't name shopId, which is in the primary key");
    });
  });
});
