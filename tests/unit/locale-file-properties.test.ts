// Any JSON as a locale file (#856): checked as InvalidModel or nothing at first use, and once accepted, read without throwing.
import fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";
import { InvalidModel, Model, withLocale } from "../../packages/arbor/src/index.ts";
import { connect } from "../../packages/arbor/src/adapters/d1/index.ts";
import { PURE_RUNS } from "../support/properties.ts";

// No D1 needed: nothing here asks it anything.
const db = connect({} as never);

const attributes = { id: "integer", name: "string" } as const;

/** Any JSON value, often one of the keys a locale file has, so the checks see near misses. */
const anyJson = fc.letrec<{ value: unknown }>((tie) => ({
  value: fc.oneof(
    { depthSize: "small" },
    fc.jsonValue({ maxDepth: 2 }),
    fc.dictionary(
      fc.constantFrom(
        "arbor",
        "messages",
        "models",
        "attributes",
        "product",
        "name",
        "blank",
        "one",
        "other",
        "few",
        "hasOne",
      ),
      tie("value"),
      { maxKeys: 4 },
    ),
  ),
}));

/** Any file at `pl`, often with an `arbor` key. */
const anyLocales = fc.record({
  pl: fc.oneof(anyJson.value, fc.record({ arbor: anyJson.value })),
});

/** A Model of its own, whose base class registers `locales`, for the checks' first use. */
function modelWith(locales: unknown) {
  abstract class CheckedRecord extends Model {
    static override locales = locales as never;
  }
  class Product extends CheckedRecord.define(attributes) {
    static override table = "products";
  }
  return Product;
}

describe("any JSON as a locale file", () => {
  test("is InvalidModel at first use or accepted, and once accepted, reads without throwing", async () => {
    await fc.assert(
      fc.asyncProperty(anyLocales, async (locales) => {
        const model = modelWith(locales);
        let product;
        try {
          product = db.model(model).build({});
        } catch (error) {
          expect(error).toBeInstanceOf(InvalidModel);
          return;
        }
        product.errors.add("name", { type: "blank" });
        const messages = await withLocale("pl", () => product.errors.fullMessages());
        expect(messages).toHaveLength(1);
        expect(typeof messages[0]).toBe("string");
      }),
      PURE_RUNS,
    );
  });
});
