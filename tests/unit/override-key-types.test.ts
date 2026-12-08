// A generated Model's override with a key its type can't have (#582): a compile error at the
// Model's static attributes, naming the attribute and the key, and InvalidModel when it's used.
import { describe, expect, expectTypeOf, test } from "vite-plus/test";
import {
  defineType,
  InvalidModel,
  Model,
  type TableAttributes,
} from "../../packages/arbor/src/index.ts";
import { connect, d1 } from "../../packages/arbor/src/adapters/d1/index.ts";

const db = connect({} as never);

const schema = {
  adapter: d1({ binding: "DB" }),
  tables: {
    items: {
      attributes: { id: { type: "integer", null: false }, count: "integer", price: "decimal" },
      primaryKey: "id",
    },
  },
} as const;

const cents = defineType({
  storedAs: "integer",
  cast: (input: unknown) => BigInt(input as number),
  serialize: (value) => Number(value),
  deserialize: (stored) => BigInt(stored),
});

type Items = typeof schema.tables.items.attributes;

abstract class ApplicationRecord extends Model {
  static override schema = schema;
}

// The interface stands in for the declarations arbor schema generates in another file.
/* oxlint-disable typescript/no-unsafe-declaration-merging */
class Quote extends ApplicationRecord {
  static override table = "items";
  static override attributes = {
    estimate: { type: "decimal", virtual: true, precision: 6, scale: 2 },
    price: { type: "decimal", precision: 6, scale: 2 },
  } as const;
}
interface Quote extends TableAttributes<Items, (typeof Quote)["attributes"]> {}

class Item extends ApplicationRecord {
  static override table = "items";
  static override attributes = {
    count: { null: false, default: () => 0 },
    price: { precision: 6, scale: 2 },
  } as const;
}
interface Item extends TableAttributes<Items, (typeof Item)["attributes"]> {}
/* oxlint-enable typescript/no-unsafe-declaration-merging */

describe("a virtual override", () => {
  test("refuses a secure token, a secure password, and digits", () => {
    // @ts-expect-error -- only a string has a secure token
    class Tokened extends ApplicationRecord {
      static override table = "items";
      static override attributes = {
        code: { type: "integer", virtual: true, secureToken: true },
      } as const;
    }
    // @ts-expect-error -- only a string has a secure password
    class Passworded extends ApplicationRecord {
      static override table = "items";
      static override attributes = {
        pin: { type: "integer", virtual: true, securePassword: true },
      } as const;
    }
    // @ts-expect-error -- only a decimal has a precision
    class Digits extends ApplicationRecord {
      static override table = "items";
      static override attributes = {
        isFeatured: { type: "boolean", virtual: true, precision: 2 },
      } as const;
    }

    for (const model of [Tokened, Passworded, Digits]) {
      expect(() => db.model(model as never)).toThrow(InvalidModel);
    }
  });

  test("takes a decimal's digits", () => {
    expect(db.model(Quote).build({ estimate: "1.005" }).estimate).toBe("1.01");
  });
});

describe("a column override that gives its type", () => {
  test("refuses digits on anything but a decimal", () => {
    // @ts-expect-error -- only a decimal has a precision
    class Counted extends ApplicationRecord {
      static override table = "items";
      static override attributes = { count: { type: "integer", precision: 2 } } as const;
    }
    // @ts-expect-error -- only a decimal has a scale
    class Priced extends ApplicationRecord {
      static override table = "items";
      static override attributes = { count: { type: cents, scale: 2 } } as const;
    }

    // @ts-expect-error -- only a decimal has a precision, and a string isn't one
    class Named extends ApplicationRecord {
      static override table = "items";
      static override attributes = { count: { type: "string", precision: 2 } } as const;
    }

    for (const model of [Counted, Priced, Named]) {
      expect(() => db.model(model as never)).toThrow(InvalidModel);
    }
  });

  test("refuses a secure token or password on anything but a string", () => {
    // @ts-expect-error -- only a string has a secure token
    class Flagged extends ApplicationRecord {
      static override table = "items";
      static override attributes = { count: { type: "boolean", secureToken: true } } as const;
    }
    // @ts-expect-error -- only a string has a secure password
    class Dated extends ApplicationRecord {
      static override table = "items";
      static override attributes = { count: { type: "datetime", securePassword: true } } as const;
    }
    // @ts-expect-error -- only a string has a secure token
    class Keyed extends ApplicationRecord {
      static override table = "items";
      static override attributes = { count: { type: "uuid", secureToken: true } } as const;
    }

    for (const model of [Flagged, Dated, Keyed]) {
      expect(() => db.model(model as never)).toThrow(InvalidModel);
    }
  });

  test("takes a decimal's digits", () => {
    expect(db.model(Quote).build({ price: "2.345" }).price).toBe("2.35");
  });

  test("is refused on the generated interface, which names the key", () => {
    type StringDigits = { count: { type: "string"; precision: 2 } };
    type BooleanToken = { count: { type: "boolean"; secureToken: true } };

    // @ts-expect-error -- only a decimal has a precision
    expectTypeOf<TableAttributes<Items, StringDigits>>().toBeObject();
    // @ts-expect-error -- only a string has a secure token
    expectTypeOf<TableAttributes<Items, BooleanToken>>().toBeObject();
  });
});

describe("a column override that leaves its type to the table", () => {
  test("refuses virtual", () => {
    // @ts-expect-error -- a virtual attribute gives its type
    class Tiered extends ApplicationRecord {
      static override table = "items";
      static override attributes = { count: { virtual: true, enum: { low: 0, high: 1 } } } as const;
    }

    expect(() => db.model(Tiered as never)).toThrow(InvalidModel);
  });

  test("takes the keys its generated type has", () => {
    const item = db.model(Item).build({ price: "2.345" });

    expect([item.count, item.price]).toEqual([0, "2.35"]);
  });

  test("refuses keys its generated type can't have", () => {
    type CountDigits = { count: { precision: 2 } };
    type CountToken = { count: { secureToken: true } };

    // @ts-expect-error -- only a decimal has a precision, and count is an integer
    expectTypeOf<TableAttributes<Items, CountDigits>>().toBeObject();
    // @ts-expect-error -- only a string has a secure token, and count is an integer
    expectTypeOf<TableAttributes<Items, CountToken>>().toBeObject();
  });
});

describe("an override", () => {
  test("refuses a key no spec has", () => {
    type Misspelled = { count: { nul: false } };
    type Retyped = { count: { type: "real"; defualt: () => 0 } };

    // @ts-expect-error -- nul isn't a key of a spec
    expectTypeOf<TableAttributes<Items, Misspelled>>().toBeObject();
    // @ts-expect-error -- defualt isn't a key of a spec
    expectTypeOf<TableAttributes<Items, Retyped>>().toBeObject();
  });

  test("of a secure password refuses keys a password doesn't have", () => {
    type DigitsPassword = { password: { securePassword: true; precision: 2 } };

    // @ts-expect-error -- a secure password has only its options
    expectTypeOf<TableAttributes<Items, DigitsPassword>>().toBeObject();
  });
});

describe("a combination of keys in an override", () => {
  test("is refused on the generated interface", () => {
    type DefaultAndGenerated = {
      count: { type: "string"; generateId: true; default: () => string };
    };
    type ReadonlyToken = { count: { type: "string"; secureToken: true; readonly: true } };

    // @ts-expect-error -- a generated id comes from generateId alone, not a default as well
    expectTypeOf<TableAttributes<Items, DefaultAndGenerated>>().toBeObject();
    // @ts-expect-error -- a token is regenerated, so it's never read-only
    expectTypeOf<TableAttributes<Items, ReadonlyToken>>().toBeObject();
  });

  test("of `virtual: true` beside a column's key is refused on the generated interface", () => {
    type VirtualId = { code: { type: "string"; virtual: true; generateId: true } };
    type VirtualEpoch = { seenAt: { type: "datetime"; virtual: true; storage: "unixSeconds" } };
    type VirtualEnum = { plan: { type: "string"; virtual: true; enum: ["free", "paid"] } };
    type VirtualReadonly = { note: { type: "string"; virtual: true; readonly: true } };

    // @ts-expect-error -- a generated id is a stored key, and a virtual attribute isn't stored
    expectTypeOf<TableAttributes<Items, VirtualId>>().toBeObject();
    // @ts-expect-error -- a storage says how a column holds a datetime
    expectTypeOf<TableAttributes<Items, VirtualEpoch>>().toBeObject();
    // @ts-expect-error -- an enum's values are stored, and a virtual attribute isn't
    expectTypeOf<TableAttributes<Items, VirtualEnum>>().toBeObject();
    // @ts-expect-error -- a virtual attribute is never written, so it can't be read-only
    expectTypeOf<TableAttributes<Items, VirtualReadonly>>().toBeObject();
  });
});
