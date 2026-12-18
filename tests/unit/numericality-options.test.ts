import { describe, expect, test } from "vite-plus/test";
import {
  between,
  defineType,
  gte,
  Model,
  type ValidationOptions,
} from "../../packages/arbor/src/index.ts";
import { connect } from "../../packages/arbor/src/adapters/d1/index.ts";

const fields = {
  id: { type: "integer", null: false },
  quantity: "real",
  price: "decimal",
  limit: "real",
  secret: "real",
  cap: "decimal",
} as const;

/** An Item's record, as a rule's function bound reads it. */
interface ItemRecord {
  quantity: number | null;
  price: string | null;
  limit: number | null;
  secret: number | null;
  cap: string | null;
}

/** The errors a quantity and price get from `rules` on each, as "attribute type: message". */
async function errorsFor(
  rules: ValidationOptions<
    ItemRecord,
    "create" | "update",
    number | string,
    (typeof fields)["quantity" | "price"]
  >,
  values: Partial<ItemRecord>,
  validated: readonly ("quantity" | "price")[] = ["quantity", "price"],
): Promise<string[]> {
  class Item extends Model.define(fields) {
    static table = "items";
    static override filterAttributes = ["secret"];
    static {
      for (const attribute of validated) this.validates(attribute, rules);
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

// A bound can be a function of the record, as comparison's can (#395).
describe("numericality: a bound from the record", () => {
  const rules = { numericality: { lessThanOrEqualTo: (item: ItemRecord) => item.limit } };

  test("passes a value within the record's bound", async () => {
    expect(await errorsFor(rules, { quantity: 3, price: "3", limit: 3 })).toEqual([]);
  });

  test("fails a value past the record's bound", async () => {
    expect(await errorsFor(rules, { quantity: 4, price: "3.5", limit: 3 })).toEqual([
      "quantity lessThanOrEqualTo: must be less than or equal to 3",
      "price lessThanOrEqualTo: must be less than or equal to 3",
    ]);
  });

  test("skips a bound the function returns null for", async () => {
    expect(await errorsFor(rules, { quantity: 4, price: "4", limit: null })).toEqual([]);
  });

  test("compares a decimal with another decimal's text, exactly", async () => {
    const capRules = { numericality: { lessThan: (item: ItemRecord) => item.cap } };
    expect(await errorsFor(capRules, { price: "2.49", cap: "2.50" }, ["price"])).toEqual([]);
    expect(await errorsFor(capRules, { price: "2.50", cap: "2.5" }, ["price"])).toEqual([
      "price lessThan: must be less than 2.5",
    ]);
  });

  test("throws for a number attribute against a decimal's text", async () => {
    const capRules = { numericality: { lessThan: (item: ItemRecord) => item.cap } };
    await expect(errorsFor(capRules, { quantity: 1, cap: "2.50" }, ["quantity"])).rejects.toThrow(
      'Item: "quantity" (a number) can\'t be compared with a string',
    );
  });

  test("shows a filtered attribute's value as [FILTERED]", async () => {
    const secretRules = { numericality: { otherThan: (item: ItemRecord) => item.secret } };
    expect(await errorsFor(secretRules, { quantity: 7, price: "8", secret: 7 })).toEqual([
      "quantity otherThan: must be other than [FILTERED]",
    ]);
  });
});

// in: a range made by between, shown as start..end (#395).
describe("numericality: in", () => {
  const rules = { numericality: { in: between(1, 10) } };

  test("passes a value in the range, both ends included", async () => {
    expect(await errorsFor(rules, { quantity: 1, price: "10.0" })).toEqual([]);
    expect(await errorsFor(rules, { quantity: 5.5, price: "1" })).toEqual([]);
  });

  test("fails a value outside the range, showing it as 1..10", async () => {
    expect(await errorsFor(rules, { quantity: 0.5, price: "10.01" })).toEqual([
      "quantity in: must be in 1..10",
      "price in: must be in 1..10",
    ]);
  });

  test("excludeEnd leaves the end out, shown as 1...10", async () => {
    const excluding = { numericality: { in: between(1, 10, { excludeEnd: true }) } };
    expect(await errorsFor(excluding, { quantity: 9.99, price: "10" })).toEqual([
      "price in: must be in 1...10",
    ]);
  });

  test("takes a range from the record, skipped when it returns null", async () => {
    const fromRecord = {
      numericality: {
        in: (item: ItemRecord) => (item.limit === null ? null : between(0, item.limit)),
      },
    };
    expect(await errorsFor(fromRecord, { quantity: 4, price: "3", limit: 3 })).toEqual([
      "quantity in: must be in 0..3",
    ]);
    expect(await errorsFor(fromRecord, { quantity: 4, price: "3", limit: null })).toEqual([]);
  });

  test("throws TypeError for a comparison that isn't a range", async () => {
    const notRange = { numericality: { in: gte(1) } };
    await expect(errorsFor(notRange, { quantity: 1 }, ["quantity"])).rejects.toThrow(
      'Item: numericality\'s "in" on "quantity" takes between(start, end)',
    );
  });

  test("shows an end that's a filtered attribute's value as [FILTERED]", async () => {
    const secretRange = {
      numericality: {
        in: (item: ItemRecord) => (item.secret === null ? null : between(1, item.secret)),
      },
    };
    expect(await errorsFor(secretRange, { quantity: 9, secret: 5 }, ["quantity"])).toEqual([
      "quantity in: must be in 1..[FILTERED]",
    ]);
  });

  test("throws TypeError for a start of another kind, even past the end", async () => {
    const mixed = { numericality: { in: () => between<number | string>("ten", 20) } };
    await expect(errorsFor(mixed, { quantity: 21 }, ["quantity"])).rejects.toThrow(
      'Item: "quantity" (a number) can\'t be compared with a string',
    );
  });

  test("allowNull skips it", async () => {
    expect(await errorsFor({ ...rules, allowNull: true }, {})).toEqual([]);
  });
});

// odd and even, of a value's whole part (#395).
describe("numericality: odd and even", () => {
  test("odd passes an odd number and fails an even one", async () => {
    const rules = { numericality: { odd: true } };
    expect(await errorsFor(rules, { quantity: 3, price: "-7" })).toEqual([]);
    expect(await errorsFor(rules, { quantity: 4, price: "0" })).toEqual([
      "quantity odd: must be odd",
      "price odd: must be odd",
    ]);
  });

  test("even passes an even number and fails an odd one", async () => {
    const rules = { numericality: { even: true } };
    expect(await errorsFor(rules, { quantity: -2, price: "10" })).toEqual([]);
    expect(await errorsFor(rules, { quantity: 1, price: "12345678901234567890123" })).toEqual([
      "quantity even: must be even",
      "price even: must be even",
    ]);
  });

  test("drops a fraction first, so 3.5 is odd", async () => {
    const rules = { numericality: { odd: true } };
    expect(await errorsFor(rules, { quantity: 3.5, price: "-1.99" })).toEqual([]);
    expect(await errorsFor(rules, { quantity: 0.5, price: "2.5" })).toEqual([
      "quantity odd: must be odd",
      "price odd: must be odd",
    ]);
  });

  test("Infinity, which a custom type can hold, is neither odd nor even", async () => {
    const unbounded = defineType({
      storedAs: "real",
      cast: (value) => value as number,
      serialize: (value) => value,
      deserialize: (cell) => cell as number,
    });
    class Reading extends Model.define({ id: { type: "integer", null: false }, level: unbounded }) {
      static table = "readings";
      static {
        this.validates("level", { numericality: { odd: true, even: true } });
      }
    }
    const reading = connect({} as never)
      .model(Reading)
      .build({ level: Infinity });
    await reading.isValid();

    expect(reading.errors.toArray().map(({ type }) => type)).toEqual(["odd", "even"]);
  });

  test("allowNull skips both", async () => {
    const rules = { numericality: { odd: true, even: true }, allowNull: true };
    expect(await errorsFor(rules, {})).toEqual([]);
  });
});

// numericality's options are typed against the Model's record (#395).
describe("numericality's option types", () => {
  test("a function bound reads the Model's attributes, and in takes between", () => {
    class Order extends Model.define({
      id: { type: "integer", null: false },
      total: "real",
      creditLimit: "real",
    }) {
      static table = "orders";
      static {
        this.validates("total", {
          numericality: {
            lessThanOrEqualTo: (order) => order.creditLimit,
            in: (order) => between(0, order.creditLimit ?? 0),
            odd: true,
          },
        });
        // @ts-expect-error "limit" isn't one of Order's attributes
        this.validates("total", { numericality: { lessThan: (order) => order.limit } });
        // @ts-expect-error in takes between(start, end), not a list
        this.validates("total", { numericality: { in: [1, 10] } });
        // @ts-expect-error a bound is a number, not a Date
        this.validates("total", { numericality: { greaterThan: new Date() } });
      }
    }

    expect(Order.name).toBe("Order");
  });
});
