// An attribute's default is typed by the attribute (#74): it returns the attribute's value, so one
// of another type is a compile error. No database.
import { describe, expect, test } from "vite-plus/test";
import { Model } from "../../packages/arbor/src/index.ts";
import { connect } from "../../packages/arbor/src/adapters/d1/index.ts";

const db = connect({} as never);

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
});
