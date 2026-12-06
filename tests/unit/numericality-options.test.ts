import { describe, expect, test } from "vite-plus/test";
import { Model, type ValidationOptions } from "../../packages/arbor/src/index.ts";
import { connect } from "../../packages/arbor/src/adapters/d1/index.ts";

const fields = {
  id: { type: "integer", null: false },
  quantity: "real",
  price: "decimal",
} as const;

/** An Item's record, as a rule's function bound reads it. */
interface ItemRecord {
  quantity: number | null;
  price: string | null;
}

/** The errors a quantity and price get from `rules` on each, as "attribute type: message". */
async function errorsFor(
  rules: ValidationOptions<ItemRecord, "create" | "update">,
  values: { quantity?: number | null; price?: string | null },
): Promise<string[]> {
  class Item extends Model.define(fields) {
    static table = "items";
    static {
      this.validates("quantity", rules);
      this.validates("price", rules);
    }
  }
  const item = connect({} as never)
    .model(Item)
    .build({ quantity: null, price: null, ...values });
  await item.isValid();
  return item.errors
    .toArray()
    .map(({ attribute, type, message }) => `${attribute} ${type}: ${message}`);
}

// numericality's equalTo and otherThan, with comparison's messages (#395).
describe("numericality: equalTo and otherThan", () => {
  test("equalTo passes an equal number or decimal", async () => {
    const rules = { numericality: { equalTo: 5 } };
    expect(await errorsFor(rules, { quantity: 5, price: "5.00" })).toEqual([]);
  });

  test("equalTo fails a different value", async () => {
    const rules = { numericality: { equalTo: 5 } };
    expect(await errorsFor(rules, { quantity: 4, price: "5.01" })).toEqual([
      "quantity equalTo: must be equal to 5",
      "price equalTo: must be equal to 5",
    ]);
  });

  test("otherThan passes a different value", async () => {
    const rules = { numericality: { otherThan: 0 } };
    expect(await errorsFor(rules, { quantity: 1, price: "0.01" })).toEqual([]);
  });

  test("otherThan fails an equal value", async () => {
    const rules = { numericality: { otherThan: 0 } };
    expect(await errorsFor(rules, { quantity: 0, price: "0.0" })).toEqual([
      "quantity otherThan: must be other than 0",
      "price otherThan: must be other than 0",
    ]);
  });

  test("allowNull skips both", async () => {
    const rules = { numericality: { equalTo: 5, otherThan: 0 }, allowNull: true };
    expect(await errorsFor(rules, {})).toEqual([]);
  });
});
