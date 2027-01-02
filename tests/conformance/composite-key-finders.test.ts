// Finding several records by composite keys (#650), and the order and keys they're read in.
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { Model, RecordNotFound } from "../../packages/arbor/src/index.ts";
import type { QueryEvent } from "../../packages/arbor/src/executor.ts";
import {
  createCompositeTables,
  keyOf,
  Order,
  Reading,
  seedOrders,
} from "../support/composite-orders.ts";
import { openHarness, type Harness } from "../support/harness.ts";

/** Orders read by the second each shop opened, a Unix time in its key. */
class TimedOrder extends Model.define({
  openedAt: { type: "datetime", null: false, column: "shop_id", storage: "unixSeconds" },
  id: { type: "integer", null: false },
}) {
  static override table = "orders";
  static override primaryKey = ["openedAt", "id"] as const;
}

describe("with a composite primary key", () => {
  let harness: Harness;
  const events: QueryEvent[] = [];
  const db = () => harness.connect({ onQuery: (event) => events.push(event) });
  const orders = () => db().model(Order);

  beforeAll(async () => {
    harness = await openHarness({ schema: "empty" });
    await createCompositeTables(harness);
    return () => harness.dispose();
  });

  beforeEach(async () => {
    await seedOrders(harness);
    await harness.exec("DELETE FROM readings");
    events.length = 0;
  });

  test("a Unix time in the key finds, lists and walks its rows as a Date", async () => {
    const first = new Date(1000);
    const second = new Date(2000);
    const timed = () => db().model(TimedOrder);
    const walked: unknown[] = [];

    expect((await timed().find([second, 1])).openedAt).toEqual(second);
    expect(
      (
        await timed().find([
          [first, 2],
          [second, 1],
        ])
      ).map(({ id }) => id),
    ).toEqual([2, 1]);
    for await (const order of timed().findEach({ batchSize: 1, start: [first, 2] })) {
      walked.push([order.openedAt, order.id]);
    }
    expect(walked).toEqual([
      [first, 2],
      [second, 1],
      [second, 2],
    ]);
  });

  describe("find with several keys", () => {
    test("resolves to the records in the keys' order, and to none that share a part of one", async () => {
      const found = await orders().find([
        [2, 2],
        [1, 1],
      ]);

      expect(found.map(keyOf)).toEqual(["2:2", "1:1"]);
    });

    test("takes each key as an argument", async () => {
      const found = await orders().find([1, 2], [2, 1]);

      expect(found.map(keyOf)).toEqual(["1:2", "2:1"]);
    });

    test("resolves to an array for a list of one key, and for an empty one", async () => {
      expect((await orders().find([[1, 2]])).map(keyOf)).toEqual(["1:2"]);
      expect(await orders().find([])).toEqual([]);
    });

    test("finds a key given twice once, whatever the form of its values", async () => {
      const found = await orders().find([1, 2], ["1", "2"]);

      expect(found.map(keyOf)).toEqual(["1:2"]);
    });

    test("keeps the Relation's order and conditions", async () => {
      const found = await orders()
        .where({ status: "open" })
        .order({ shopId: "desc" })
        .find([1, 1], [2, 2]);

      expect(found.map(keyOf)).toEqual(["2:2", "1:1"]);
    });

    test("throws RecordNotFound when a row has each part, but none has both", async () => {
      await expect(orders().find([1, 1], [3, 2])).rejects.toThrow(
        new RecordNotFound(
          "Couldn't find all Order records with 'shopId, id': ((1, 1), (3, 2)) (found 1 results, but was looking for 2)",
        ),
      );
    });

    test("reports a value that can't be cast as missing", async () => {
      await expect(orders().find([1, 1], [1, "two"])).rejects.toThrow(RecordNotFound);
    });

    test("tells infinities apart in the keys it can't find", async () => {
      const found = orders().find([
        [1, Infinity],
        [1, -Infinity],
      ]);

      await expect(found).rejects.toThrow("looking for 2");
    });

    test("binds no more values than the key has attributes, for any number of keys", async () => {
      const keys = Array.from({ length: 400 }, (_, index) => [9, index] as const);

      await expect(orders().find(keys)).rejects.toThrow(RecordNotFound);

      expect(events).toHaveLength(1);
      expect(events[0]!.params.length).toBeLessThanOrEqual(2);
    });

    test("matches text and datetimes as their attributes do", async () => {
      const readings = db().model(Reading);
      const first = new Date("2027-01-01T00:00:00.000Z");
      const second = new Date("2027-01-01T00:00:00.250Z");
      for (const [device, at, level] of [
        ["l'étage 🌡️", first, 1],
        ["l'étage 🌡️", second, 2],
        ["cellar", first, 3],
      ] as const) {
        await readings.createOrThrow({ device, at, level });
      }

      const found = await readings.find(["l'étage 🌡️", second], ["cellar", first]);

      expect(found.map(({ level }) => level)).toEqual([2, 3]);
    });
  });

  describe("without an order of its own", () => {
    test("first and last go by the whole key", async () => {
      expect(keyOf((await orders().first())!)).toBe("1:1");
      expect(keyOf((await orders().last())!)).toBe("2:2");
    });

    test("a page's tied rows are ordered by the whole key", async () => {
      const page = await orders().order({ id: "desc" }).paginate({ page: 1, perPage: 3 });

      expect(page.records.map(keyOf)).toEqual(["1:2", "2:2", "1:1"]);
    });

    test("a page's order adds only the key's attributes it doesn't have", async () => {
      const page = await orders().order({ shopId: "desc" }).paginate({ page: 1, perPage: 2 });

      expect(page.records.map(keyOf)).toEqual(["2:1", "2:2"]);
    });
  });

  describe("ids", () => {
    test("resolves to each record's key as a list of its values", async () => {
      expect(await orders().order({ shopId: "desc", id: "desc" }).limit(2).ids()).toEqual([
        [2, 2],
        [2, 1],
      ]);
    });

    test("gives keys find takes", async () => {
      const keys = await orders().where({ id: 1 }).order({ shopId: "asc" }).ids();

      expect((await orders().find(keys)).map(keyOf)).toEqual(["1:1", "2:1"]);
    });
  });

  describe("excluding", () => {
    test("leaves out the records given, and none that share a part of their key", async () => {
      const left = await orders().find([1, 1], [2, 2]);

      const others = await orders().excluding(left).order({ shopId: "asc" }).toArray();

      expect(others.map(keyOf)).toEqual(["1:2", "2:1"]);
    });

    test("leaves out nothing for a record without its whole key", async () => {
      const unsaved = orders().build({ shopId: 1 });

      expect(await orders().excluding(unsaved).count()).toBe(4);
    });

    test("is dropped by unscope only when every attribute of the key is named", async () => {
      const others = orders().excluding(await orders().find([1, 1]));

      expect(await others.unscope({ where: "id" }).count()).toBe(3);
      expect(await others.unscope({ where: ["shopId", "id"] }).count()).toBe(4);
    });

    test("carries no value over to a record built from it", async () => {
      const others = orders().excluding(await orders().find([1, 1]));

      expect(others.build().attributes()).not.toHaveProperty("shopId", 1);
    });
  });
});
