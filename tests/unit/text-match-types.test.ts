import { describe, expectTypeOf, test } from "vite-plus/test";
import {
  contains,
  defineType,
  endsWith,
  Model,
  startsWith,
} from "../../packages/arbor/src/index.ts";

/** Sizes kept as text: `"S,M,L"`. */
const sizeList = defineType({
  storedAs: "string",
  cast: (input) => input as string[],
  serialize: (sizes) => sizes.join(","),
  deserialize: (text) => text.split(","),
});

/** Cents kept as an integer. */
const cents = defineType({
  storedAs: "integer",
  cast: (input) => input as { cents: number },
  serialize: (value) => value.cents,
  deserialize: (stored) => ({ cents: stored }),
});

class Item extends Model.define({
  id: { type: "integer", null: false },
  name: { type: "string", null: false },
  note: "string",
  status: { type: "string", enum: ["draft", "live"] },
  sizes: sizeList,
  price: cents,
  token: "uuid",
  amount: "decimal",
  day: "date",
  at: "time",
  count: "integer",
}) {
  static table = "items";
}

describe("text matches, typed", () => {
  test("where takes them on attributes stored as text, and nowhere else", () => {
    // Type-checked, never run: these would query.
    const typed = () => {
      Item.where({ name: contains("a"), note: startsWith("b"), status: endsWith("t") });
      Item.where({ sizes: contains("M") });
      Item.whereNot({ name: contains("a") });
      // @ts-expect-error a uuid isn't text to match, though its values are strings
      Item.where({ token: contains("a") });
      // @ts-expect-error nor is a decimal
      Item.where({ amount: startsWith("1") });
      // @ts-expect-error nor a date
      Item.where({ day: startsWith("2026") });
      // @ts-expect-error nor a time
      Item.where({ at: endsWith("00") });
      // @ts-expect-error nor an integer
      Item.where({ count: contains("1") });
      // @ts-expect-error nor a custom type stored as an integer
      Item.where({ price: contains("1") });
      // @ts-expect-error the text is text
      contains(1);
      // @ts-expect-error and never null
      startsWith(null);
    };
    expectTypeOf(typed).toBeFunction();
  });
});
