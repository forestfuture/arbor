// Validating associated records whose primary keys are composite (#650): a row in progress is known by its whole key.
import { beforeAll, beforeEach, expect, test } from "vite-plus/test";
import { belongsTo } from "../../packages/arbor/src/index.ts";
import { createCompositeTables, Order, seedOrders } from "../support/composite-orders.ts";
import { openHarness, type Harness } from "../support/harness.ts";

let harness: Harness;

beforeAll(async () => {
  harness = await openHarness({ schema: "empty" });
  await createCompositeTables(harness);
  return () => harness.dispose();
});

beforeEach(() => seedOrders(harness));

/** An order that another follows, whose id its item count holds. Stops a validation without end. */
class LinkedOrder extends Order {
  static override modelName = "LinkedOrder";
  static validations = 0;
  next = belongsTo(LinkedOrder, { foreignKey: "itemCount", primaryKey: "id" });

  static {
    this.validatesAssociated("next");
    this.beforeValidation(() => {
      if (++this.validations > 10) throw new Error("validating went round again");
    });
  }
}

test("validatesAssociated ends where records with composite keys lead back to the first", async () => {
  await harness.exec("DELETE FROM orders WHERE shop_id = 2");
  await harness.exec("UPDATE orders SET item_count = 3 - id");
  const first = await harness.connect().model(LinkedOrder).find([1, 1]);

  expect(await first.isValid()).toBe(true);
});
