/* oxlint-disable typescript/no-unsafe-declaration-merging -- the interface stands in for the
   declarations arbor schema generates, which merge from another file: the accessors they
   type are defined when the Model's attributes resolve. */
// A `comparison` or `numericality` bound is typed by the attribute it validates (#804): one that
// can't compare with the attribute's value is a compile error. No database: the records are built.
import { describe, expect, test } from "vite-plus/test";
import { between, Model, type TableAttributes } from "../../packages/arbor/src/index.ts";
import { connect, d1 } from "../../packages/arbor/src/adapters/d1/index.ts";

const db = connect({} as never);

const orderAttributes = {
  id: "integer",
  total: "real",
  quantity: "integer",
  cap: "decimal",
  price: "decimal",
  label: "string",
  shipsAt: "datetime",
} as const;

const fields = {
  total: 5,
  quantity: 2,
  cap: "10.00",
  price: "4.50",
  label: "lamp",
  shipsAt: new Date("2026-01-02T00:00:00Z"),
};

/** The error types a record's validation adds, or the message of the error it throws. */
async function validated(model: typeof Model): Promise<string[]> {
  const record = db.model(model as never).build(fields as never) as Model;
  try {
    await record.isValid();
  } catch (error) {
    return [(error as Error).message];
  }
  return record.errors.toArray().map(({ attribute, type }) => `${attribute} ${type}`);
}

describe("a bound on a number attribute", () => {
  test("that's decimal text is refused in numericality, where it throws when validated", async () => {
    class Order extends Model.define(orderAttributes) {
      static {
        // @ts-expect-error -- a real compares with numbers, not a decimal's text
        this.validates("total", { numericality: { lessThan: (order) => order.cap } });
      }
    }

    expect(await validated(Order)).toEqual([
      'Order: "total" (a number) can\'t be compared with a string',
    ]);
  });

  test("that's decimal text is refused in comparison, where it throws when validated", async () => {
    class Item extends Model.define(orderAttributes) {
      static {
        // @ts-expect-error -- an integer compares with numbers, not a decimal's text
        this.validates("quantity", { comparison: { lessThan: (item) => item.price } });
      }
    }

    expect(await validated(Item)).toEqual([
      'Item: "quantity" (a number) can\'t be compared with a string',
    ]);
  });

  test("that's a Date is refused in comparison, as a value or a function", async () => {
    class Order extends Model.define(orderAttributes) {
      static {
        // @ts-expect-error -- a real compares with numbers, not a Date
        this.validates("total", { comparison: { lessThan: (order) => order.shipsAt } });
        // @ts-expect-error -- a real compares with numbers, not a Date
        this.validates("total", { comparison: { greaterThan: new Date(0) } });
      }
    }

    expect(await validated(Order)).toEqual([
      'Order: "total" (a number) can\'t be compared with a Date',
    ]);
  });

  test("that's a string is refused in comparison", async () => {
    class Order extends Model.define(orderAttributes) {
      static {
        // @ts-expect-error -- a real compares with numbers, not a string
        this.validates("total", { comparison: { equalTo: "5" } });
      }
    }

    expect(await validated(Order)).toEqual([
      'Order: "total" (a number) can\'t be compared with a string',
    ]);
  });

  test("that's a range of decimal text is refused in numericality's in", async () => {
    class Order extends Model.define(orderAttributes) {
      static {
        this.validates("total", {
          // @ts-expect-error -- a real's range is of numbers
          numericality: { in: (order) => between(order.price ?? "0", order.cap ?? "1") },
        });
      }
    }

    expect(await validated(Order)).toEqual([
      'Order: "total" (a number) can\'t be compared with a string',
    ]);
  });

  test("that's a number compiles, as a value or a function", async () => {
    class Order extends Model.define(orderAttributes) {
      static {
        this.validates("total", {
          numericality: { lessThan: (order) => (order.quantity ?? 0) * 10 },
        });
        this.validates("quantity", { comparison: { greaterThan: 0, lessThan: (o) => o.total } });
        this.validates("total", { numericality: { in: () => between(0, 100) } });
      }
    }

    expect(await validated(Order)).toEqual([]);
  });
});

describe("a bound on a decimal attribute", () => {
  test("that's decimal text or a number compiles, for both validators", async () => {
    class Order extends Model.define(orderAttributes) {
      static {
        this.validates("price", { numericality: { lessThan: (order) => order.cap } });
        this.validates("price", { numericality: { greaterThan: 0, lessThan: (o) => o.total } });
        this.validates("price", { comparison: { lessThanOrEqualTo: (order) => order.cap } });
      }
    }

    expect(await validated(Order)).toEqual([]);
  });
});

describe("a bound on a datetime attribute", () => {
  test("that's a Date compiles", async () => {
    class Order extends Model.define(orderAttributes) {
      static {
        this.validates("shipsAt", { comparison: { greaterThan: new Date(0) } });
      }
    }

    expect(await validated(Order)).toEqual([]);
  });

  test("that's a number is refused", async () => {
    class Order extends Model.define(orderAttributes) {
      static {
        // @ts-expect-error -- a datetime compares with Dates, not numbers
        this.validates("shipsAt", { comparison: { lessThan: (order) => order.total } });
      }
    }

    expect(await validated(Order)).toEqual([
      'Order: "shipsAt" (a Date) can\'t be compared with a number',
    ]);
  });
});

const schema = {
  adapter: d1({ binding: "DB" }),
  tables: { orders: { attributes: orderAttributes, primaryKey: "id" } },
} as const;

abstract class ApplicationRecord extends Model {
  static override schema = schema;
}

class Invoice extends ApplicationRecord {
  static override table = "orders";

  static {
    this.validates("price", { numericality: { lessThan: (invoice) => invoice.cap } });
    // @ts-expect-error -- a real compares with numbers, not a decimal's text
    this.validates("total", { numericality: { lessThan: (invoice) => invoice.cap } });
    // @ts-expect-error -- a real compares with numbers, not a Date
    this.validates("total", { comparison: { lessThan: (invoice) => invoice.shipsAt } });
  }
}
interface Invoice extends TableAttributes<typeof orderAttributes> {}

describe("a generated Model's bound", () => {
  test("is typed by its attribute", async () => {
    expect(await validated(Invoice as never)).toEqual([
      'Invoice: "total" (a number) can\'t be compared with a string',
    ]);
  });
});
