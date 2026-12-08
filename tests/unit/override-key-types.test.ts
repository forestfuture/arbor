// A generated Model's override with a key its type can't have (#582): a compile error at the
// Model's static attributes, naming the attribute and the key, and InvalidModel when it's used.
import { describe, expect, test } from "vite-plus/test";
import { InvalidModel, Model, type TableAttributes } from "../../packages/arbor/src/index.ts";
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

abstract class ApplicationRecord extends Model {
  static override schema = schema;
}

// The interface stands in for the declarations arbor schema generates in another file.
/* oxlint-disable typescript/no-unsafe-declaration-merging */
class Quote extends ApplicationRecord {
  static override table = "items";
  static override attributes = {
    estimate: { type: "decimal", virtual: true, precision: 6, scale: 2 },
  } as const;
}
interface Quote extends TableAttributes<
  typeof schema.tables.items.attributes,
  (typeof Quote)["attributes"]
> {}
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
