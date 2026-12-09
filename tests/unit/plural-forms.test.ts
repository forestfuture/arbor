// Plural forms of error messages, chosen by a Model's locale (#214).
import { describe, expect, test } from "vite-plus/test";
import { Model } from "../../packages/arbor/src/index.ts";
import { connect } from "../../packages/arbor/src/adapters/d1/index.ts";

// No D1 needed: none of these validations asks it anything.
const db = connect({} as never);

const attributes = { id: "integer", name: "string" } as const;

class PolishRecord extends Model {
  static override locale = "pl";

  static {
    this.errorMessages({
      tooShort: {
        one: "jest za krótka (minimum to 1 znak)",
        few: "jest za krótka (minimum to %{count} znaki)",
        many: "jest za krótka (minimum to %{count} znaków)",
        other: "jest za krótka (minimum to %{count} znaku)",
      },
    });
  }
}

/** A Model of `base` whose name needs at least `minimum` characters. */
function needingAtLeast(base: typeof Model, minimum: number) {
  return class extends base.define(attributes) {
    static override table = "people";

    static {
      this.validates("name", { length: { minimum } });
    }
  };
}

/** The messages for `name` on a record of `model` with an empty name, once validated. */
async function nameMessages(model: ReturnType<typeof needingAtLeast>): Promise<string[]> {
  const record = db.model(model).build({ name: "" });
  await record.isValid();
  return record.errors.get("name");
}

describe("plural forms in a Model's locale", () => {
  test("a Polish base class's message reads its few form for a minimum of 3", async () => {
    expect(await nameMessages(needingAtLeast(PolishRecord, 3))).toEqual([
      "jest za krótka (minimum to 3 znaki)",
    ]);
  });

  test("a Polish base class's message reads its many form for a minimum of 5", async () => {
    expect(await nameMessages(needingAtLeast(PolishRecord, 5))).toEqual([
      "jest za krótka (minimum to 5 znaków)",
    ]);
  });
});
