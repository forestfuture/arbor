// An attribute's default is typed by the attribute (#74): it returns the attribute's value, so one
// of another type is a compile error. No database: a Model with a refused default is never built.
import { describe, expect, expectTypeOf, test } from "vite-plus/test";
import { defineType, Model, type TableAttributes } from "../../packages/arbor/src/index.ts";
import { connect, d1 } from "../../packages/arbor/src/adapters/d1/index.ts";

const db = connect({} as never);

const cents = defineType({
  storedAs: "integer",
  cast: (input: unknown) => BigInt(input as number),
  serialize: (value) => Number(value),
  deserialize: (stored) => BigInt(stored),
});

describe("a default declared with define", () => {
  test("returns its attribute's type", () => {
    class Product extends Model.define({
      id: "integer",
      name: { type: "string", default: () => "Lamp" },
      priceCents: { type: "integer", default: () => 0 },
      listedAt: { type: "datetime", default: () => new Date() },
    }) {}

    const product = db.model(Product).build();

    expect([product.name, product.priceCents, product.listedAt instanceof Date]).toEqual([
      "Lamp",
      0,
      true,
    ]);
  });

  test("refuses a value of another type", () => {
    Model.define({
      // @ts-expect-error -- an integer's default returns a number
      priceCents: { type: "integer", default: () => "free" },
      // @ts-expect-error -- a datetime's default returns a Date
      listedAt: { type: "datetime", default: () => "today" },
      // @ts-expect-error -- a boolean's default returns a boolean
      isListed: { type: "boolean", default: () => 1 },
    });
  });

  test("returns null only for a nullable attribute", () => {
    class Product extends Model.define({
      id: "integer",
      note: { type: "string", default: () => null },
    }) {}
    Model.define({
      // @ts-expect-error -- a non-null attribute's default never returns null
      name: { type: "string", null: false, default: () => null },
    });

    expect(db.model(Product).build().note).toBeNull();
  });

  test("returns a string for an enum, one of its names", () => {
    class Post extends Model.define({
      id: "integer",
      status: { type: "string", enum: ["draft", "published"], default: () => "draft" },
      kind: { type: "integer", enum: { note: 0, link: 1 }, null: false, default: () => "link" },
    }) {}
    Model.define({
      // @ts-expect-error -- an enum's default returns a name, not the value it's stored as
      kind: { type: "integer", enum: { note: 0, link: 1 }, default: () => 0 },
    });

    const post = db.model(Post).build();

    expect([post.status, post.kind]).toEqual(["draft", "link"]);
  });

  test("returns a custom type's value", () => {
    class Product extends Model.define({
      id: "integer",
      priceCents: { type: cents, default: () => 0n },
    }) {}
    Model.define({
      // @ts-expect-error -- a custom type's default returns its value
      priceCents: { type: cents, default: () => "0" },
    });

    expect(db.model(Product).build().priceCents).toBe(0n);
  });

  test("returns anything for json", () => {
    class Product extends Model.define({
      id: "integer",
      tags: { type: "json", default: () => ["new"] },
      options: { type: "json", null: false, default: () => ({ color: "red" }) },
    }) {}

    expect(db.model(Product).build().tags).toEqual(["new"]);
  });

  test("returns a virtual attribute's type", () => {
    class Product extends Model.define({
      id: "integer",
      quantity: { type: "integer", virtual: true, default: () => 1 },
    }) {}
    Model.define({
      // @ts-expect-error -- a virtual integer's default returns a number
      discount: { type: "integer", virtual: true, default: () => "none" },
    });

    expect(db.model(Product).build().quantity).toBe(1);
  });
});

const schema = {
  adapter: d1({ binding: "DB" }),
  tables: {
    products: {
      attributes: {
        id: { type: "integer", null: false },
        name: { type: "string", null: false },
        priceCents: "integer",
        status: { type: "string", enum: ["draft", "listed"] },
      },
      primaryKey: "id",
    },
  },
} as const;

type Products = typeof schema.tables.products.attributes;

abstract class ApplicationRecord extends Model {
  static override schema = schema;
}

// Each interface stands in for the declarations arbor schema generates in another file, which is
// where a mismatched override's error is reported, as on TableAttributes in the tests below.
/* oxlint-disable typescript/no-unsafe-declaration-merging */
class Product extends ApplicationRecord {
  static override table = "products";
  static override attributes = {
    name: { default: () => "Lamp" },
    priceCents: { default: () => null },
    status: { default: () => "draft" },
  } as const;
}
interface Product extends TableAttributes<Products, (typeof Product)["attributes"]> {}

class Retyped extends ApplicationRecord {
  static override table = "products";
  static override attributes = {
    name: { type: "json", default: () => ({ en: "Lamp" }) },
    priceCents: { type: "datetime", default: () => new Date() },
  } as const;
}
interface Retyped extends TableAttributes<Products, (typeof Retyped)["attributes"]> {}

class PricedByText extends ApplicationRecord {
  static override table = "products";
  static override attributes = { priceCents: { default: () => "free" } } as const;
}
// @ts-expect-error -- the generated integer's default returns a number
interface PricedByText extends TableAttributes<Products, (typeof PricedByText)["attributes"]> {}
/* oxlint-enable typescript/no-unsafe-declaration-merging */

describe("an override's default", () => {
  test("returns the generated attribute's type", () => {
    const product = db.model(Product).build();

    expect([product.name, product.priceCents, product.status]).toEqual(["Lamp", null, "draft"]);
  });

  test("returns the override's own type when it gives one", () => {
    const retyped = db.model(Retyped).build();

    expect([retyped.name, retyped.priceCents instanceof Date]).toEqual([{ en: "Lamp" }, true]);
  });

  test("refuses a value of another type", () => {
    type PricedByText = { priceCents: { default: () => string } };
    type NullName = { name: { default: () => null } };
    type RetypedWrongly = { priceCents: { type: "datetime"; default: () => number } };
    type Discounted = { discount: { type: "integer"; virtual: true; default: () => string } };

    // @ts-expect-error -- the generated integer's default returns a number
    expectTypeOf<TableAttributes<Products, PricedByText>>().toBeObject();
    // @ts-expect-error -- the generated non-null string's default never returns null
    expectTypeOf<TableAttributes<Products, NullName>>().toBeObject();
    // @ts-expect-error -- the override's datetime's default returns a Date
    expectTypeOf<TableAttributes<Products, RetypedWrongly>>().toBeObject();
    // @ts-expect-error -- a virtual integer's default returns a number
    expectTypeOf<TableAttributes<Products, Discounted>>().toBeObject();
  });

  test("refused on a generated Model's interface still throws when a record is built", () => {
    expect(() => db.model(PricedByText).build()).toThrow(TypeError);
  });
});
