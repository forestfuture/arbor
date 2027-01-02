/* oxlint-disable typescript/no-unsafe-declaration-merging -- the interface stands in for the
   declaration arbor schema generates, which merges from another file. */
// What `find` and the writes by key accept and return for a composite primary key (#650).
import { describe, expectTypeOf, test } from "vite-plus/test";
import { Model, type Relation, type TableAttributes } from "../../packages/arbor/src/index.ts";
import type { QueryableClass } from "../../packages/arbor/src/model.ts";
import { User } from "../fixtures/models/user.ts";

class Order extends Model.define({ shopId: "integer", id: "integer", itemCount: "integer" }) {
  static primaryKey = ["shopId", "id"] as const;
}

class Reading extends Model.define({
  device: { type: "string", null: false },
  at: { type: "datetime", null: false },
}) {
  static primaryKey = ["device", "at"] as const;
}

const orders = { shopId: "integer", id: "integer" } as const;
declare abstract class ApplicationRecord extends Model {}
interface GeneratedOrder extends TableAttributes<typeof orders, {}, ["shopId", "id"]> {}
declare class GeneratedOrder extends ApplicationRecord {}

/** Never run: only its types are checked. */
const typesOnly = (_check: () => Promise<void>) => {};

describe("a generated Model's composite key", () => {
  test("finds one record by one key, and an array by several", () => {
    typesOnly(async () => {
      expectTypeOf(await GeneratedOrder.find([1, 2])).toEqualTypeOf<GeneratedOrder>();
      expectTypeOf(await GeneratedOrder.find([[1, 2]])).toEqualTypeOf<GeneratedOrder[]>();
      expectTypeOf(await GeneratedOrder.find([1, 2], [1, 3])).toEqualTypeOf<GeneratedOrder[]>();
      expectTypeOf(await GeneratedOrder.limit(1).find([1, 2])).toEqualTypeOf<GeneratedOrder>();
    });
  });

  test("is a list of as many values as it has attributes", () => {
    typesOnly(async () => {
      // @ts-expect-error -- a value alone
      await GeneratedOrder.find(1);
      // @ts-expect-error -- its values as arguments
      await GeneratedOrder.find(1, 2);
      // @ts-expect-error -- a value too few
      await GeneratedOrder.find([1]);
      // @ts-expect-error -- a value too many
      await GeneratedOrder.find([1, 2, 3]);
      // @ts-expect-error -- a value alone, on a Relation
      await GeneratedOrder.limit(1).find(1);
      // @ts-expect-error -- its values as arguments, on a Relation
      await GeneratedOrder.limit(1).find(1, 2);
    });
  });
});

describe("a hand-declared Model's composite key", () => {
  test("finds one record by one key, and an array by several", () => {
    typesOnly(async () => {
      expectTypeOf(await Order.find([1, 2])).toEqualTypeOf<Order>();
      expectTypeOf(await Order.find([[1, 2]])).toEqualTypeOf<Order[]>();
      expectTypeOf(await Order.limit(1).find([1, 2])).toEqualTypeOf<Order>();
      expectTypeOf(await Order.limit(1).find([1, 2], [1, 3])).toEqualTypeOf<Order[]>();
    });
  });
});

describe("writes, ids and batches by a composite key", () => {
  test("take a key, or several", () => {
    typesOnly(async () => {
      expectTypeOf(await GeneratedOrder.destroy([1, 2])).toEqualTypeOf<GeneratedOrder>();
      expectTypeOf(await GeneratedOrder.destroy([[1, 2]])).toEqualTypeOf<GeneratedOrder[]>();
      await GeneratedOrder.delete([1, 2]);
      await GeneratedOrder.delete([[1, 2]]);
      // @ts-expect-error -- a value alone
      await GeneratedOrder.delete(1);
      await Order.incrementCounter("itemCount", [1, 2]);
      await Order.incrementCounter("itemCount", [
        [1, 2],
        [2, 1],
      ]);
    });
  });

  test("give each of the key's values in its attribute's type", () => {
    typesOnly(async () => {
      expectTypeOf(await Reading.ids()).toEqualTypeOf<[string, Date][]>();
      expectTypeOf(await Reading.limit(1).ids()).toEqualTypeOf<[string, Date][]>();
      expectTypeOf(await User.ids()).toEqualTypeOf<(string | number)[]>();
      await Reading.find(["attic", new Date()]);
      // @ts-expect-error -- a date where the device goes
      await Reading.find([new Date(), "2027-01-01"]);
    });
  });

  test("start and finish at one key", () => {
    typesOnly(async () => {
      Order.findEach({ start: [1, 2], finish: [2, 1] });
      Order.limit(5).inBatches({ start: [1, 2] });
      // @ts-expect-error -- a value alone
      Order.findEach({ start: 1 });
      // @ts-expect-error -- a list, for a key of one attribute
      User.findEach({ start: [1, 2] });
    });
  });
});

describe("a key of one attribute", () => {
  test("finds several records by a list", () => {
    typesOnly(async () => {
      expectTypeOf(await User.find(1)).toEqualTypeOf<User>();
      expectTypeOf(await User.find([1, 2])).toEqualTypeOf<User[]>();
      expectTypeOf(await User.limit(1).find([1, 2])).toEqualTypeOf<User[]>();
    });
  });

  test("finds a record of whichever Model a function is given", () => {
    typesOnly(async () => {
      const load = async <C extends QueryableClass>(model: C, id: number) => model.find(id);
      const loadIn = async <M extends Model>(records: Relation<M>, id: number) => records.find(id);
      expectTypeOf(await load(User, 1)).toEqualTypeOf<User>();
      expectTypeOf(await loadIn(User.limit(1), 1)).toEqualTypeOf<User>();
    });
  });
});
