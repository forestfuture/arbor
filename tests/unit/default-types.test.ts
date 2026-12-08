// An attribute's default is typed by the attribute (#74): it returns the attribute's value, so one
// of another type is a compile error. No database: a Model with a refused default is never built.
import { describe, expect, test } from "vite-plus/test";
import { defineType, Model } from "../../packages/arbor/src/index.ts";
import { connect } from "../../packages/arbor/src/adapters/d1/index.ts";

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
    class Product extends Model.define({
      // @ts-expect-error -- an integer's default returns a number
      priceCents: { type: "integer", default: () => "free" },
      // @ts-expect-error -- a datetime's default returns a Date
      listedAt: { type: "datetime", default: () => "today" },
      // @ts-expect-error -- a boolean's default returns a boolean
      isListed: { type: "boolean", default: () => 1 },
    }) {}

    expect(Product.name).toBe("Product");
  });

  test("returns null only for a nullable attribute", () => {
    class Product extends Model.define({
      id: "integer",
      note: { type: "string", default: () => null },
    }) {}
    class Refused extends Model.define({
      // @ts-expect-error -- a non-null attribute's default never returns null
      name: { type: "string", null: false, default: () => null },
    }) {}

    expect(db.model(Product).build().note).toBeNull();
    expect(Refused.name).toBe("Refused");
  });

  test("of an enum returns a string, one of its names", () => {
    class Post extends Model.define({
      id: "integer",
      status: { type: "string", enum: ["draft", "published"], default: () => "draft" },
      kind: { type: "integer", enum: { note: 0, link: 1 }, null: false, default: () => "link" },
    }) {}
    class Refused extends Model.define({
      // @ts-expect-error -- an enum's default returns a name, not the value it's stored as
      kind: { type: "integer", enum: { note: 0, link: 1 }, default: () => 0 },
    }) {}

    const post = db.model(Post).build();

    expect([post.status, post.kind]).toEqual(["draft", "link"]);
    expect(Refused.name).toBe("Refused");
  });

  test("returns a custom type's value", () => {
    class Product extends Model.define({
      id: "integer",
      priceCents: { type: cents, default: () => 0n },
    }) {}
    class Refused extends Model.define({
      // @ts-expect-error -- a custom type's default returns its value
      priceCents: { type: cents, default: () => "0" },
    }) {}

    expect(db.model(Product).build().priceCents).toBe(0n);
    expect(Refused.name).toBe("Refused");
  });

  test("returns anything for json", () => {
    class Product extends Model.define({
      id: "integer",
      tags: { type: "json", default: () => ["new"] },
      options: { type: "json", null: false, default: () => ({ color: "red" }) },
    }) {}

    expect(db.model(Product).build().tags).toEqual(["new"]);
  });

  test("of a virtual attribute returns its type", () => {
    class Product extends Model.define({
      id: "integer",
      quantity: { type: "integer", virtual: true, default: () => 1 },
    }) {}
    class Refused extends Model.define({
      // @ts-expect-error -- a virtual integer's default returns a number
      discount: { type: "integer", virtual: true, default: () => "none" },
    }) {}

    expect(db.model(Product).build().quantity).toBe(1);
    expect(Refused.name).toBe("Refused");
  });
});
