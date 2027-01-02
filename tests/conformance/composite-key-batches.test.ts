// Batch iteration over a composite primary key (#650): each batch starts after the last one's whole key.
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import type { QueryEvent } from "../../packages/arbor/src/executor.ts";
import {
  createCompositeTables,
  keyOf,
  Order,
  orderRows,
  Reading,
  seedOrders,
} from "../support/composite-orders.ts";
import { openHarness, type Harness } from "../support/harness.ts";

/** Every value an async iterable yields, in order. */
async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const values: T[] = [];
  for await (const value of iterable) values.push(value);
  return values;
}

describe("batches over a composite primary key", () => {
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
    await harness.exec(
      "INSERT INTO orders (shop_id, id, status, item_count) VALUES (1, 3, 'open', 0)",
    );
    events.length = 0;
  });

  test("go by the whole key, a batch ending between a shop's orders", async () => {
    const batches = await collect(orders().findInBatches({ batchSize: 2 }));

    expect(batches.map((batch) => batch.map(keyOf))).toEqual([
      ["1:1", "1:2"],
      ["1:3", "2:1"],
      ["2:2"],
    ]);
  });

  test("go from the largest key down with order desc", async () => {
    const found = await collect(orders().findEach({ batchSize: 2, order: "desc" }));

    expect(found.map(keyOf)).toEqual(["2:2", "2:1", "1:3", "1:2", "1:1"]);
  });

  test("start and finish at a whole key, both included", async () => {
    const found = await collect(orders().findEach({ batchSize: 2, start: [1, 2], finish: [2, 1] }));

    expect(found.map(keyOf)).toEqual(["1:2", "1:3", "2:1"]);
  });

  test("start and finish from the largest down with order desc", async () => {
    const found = await collect(
      orders().findEach({ batchSize: 2, start: [2, 1], finish: [1, 2], order: "desc" }),
    );

    expect(found.map(keyOf)).toEqual(["2:1", "1:3", "1:2"]);
  });

  test("keep the Relation's conditions and limit", async () => {
    const found = await collect(
      orders().where({ status: "open" }).limit(2).findEach({ batchSize: 1 }),
    );

    expect(found.map(keyOf)).toEqual(["1:1", "1:3"]);
  });

  test("as Relations write only their own rows", async () => {
    const changed: number[] = [];
    for await (const batch of orders().inBatches({ batchSize: 2 })) {
      changed.push(await batch.updateAll({ status: "late" }));
    }

    expect(changed).toEqual([2, 2, 1]);
    expect(await orderRows(harness)).toEqual([
      "1:1 late",
      "1:2 late",
      "1:3 late",
      "2:1 late",
      "2:2 late",
    ]);
  });

  test("go by text and datetimes as the database sorts them", async () => {
    await harness.exec("DELETE FROM readings");
    const readings = db().model(Reading);
    const times = [0, 250, 500].map((ms) => new Date(Date.UTC(2027, 0, 1, 0, 0, 0, ms)));
    for (const [level, [device, at]] of [
      ["attic", times[0]!] as const,
      ["attic", times[1]!] as const,
      ["attic", times[2]!] as const,
      ["cellar", times[0]!] as const,
    ].entries()) {
      await readings.createOrThrow({ device, at, level });
    }

    const found = await collect(readings.findEach({ batchSize: 1, start: ["attic", times[1]!] }));

    expect(found.map(({ level }) => level)).toEqual([1, 2, 3]);
  });

  test.each([
    ["a value alone", { start: 1 }],
    ["too few values", { finish: [1] }],
    ["a list of keys", { start: [[1, 1]] }],
    ["a key with a null", { finish: [2, null] }],
  ])("refuse %s as a key, before any query", (_shape, options) => {
    expect(() => orders().findEach(options as never)).toThrow(TypeError);
    expect(events).toEqual([]);
  });

  test("refuse distinct() with a select() of only a part of the key", () => {
    expect(() => orders().select("id").distinct().findEach()).toThrow(
      "Order's batches follow the primary key, which distinct() with select() doesn't load; select it too",
    );
  });
});
