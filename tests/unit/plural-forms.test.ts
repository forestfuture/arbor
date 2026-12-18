// Plural forms of error messages, chosen by the locale they're read in (#214).
import { describe, expect, expectTypeOf, test } from "vite-plus/test";
import { InvalidModel, Model, type ErrorMessage } from "../../packages/arbor/src/index.ts";
import { connect } from "../../packages/arbor/src/adapters/d1/index.ts";

// No D1 needed: none of these validations asks it anything.
const db = connect({} as never);

const attributes = { id: "integer", name: "string" } as const;

class PolishRecord extends Model {
  static override defaultLocale = "pl";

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

describe("plural forms in a Model's default locale", () => {
  test("a Model's default locale is English unless set", () => {
    class Shelf extends Model.define(attributes) {
      static override table = "shelves";
    }

    expect([Model.defaultLocale, Shelf.defaultLocale, PolishRecord.defaultLocale]).toEqual([
      "en",
      "en",
      "pl",
    ]);
  });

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

  test("a form the message doesn't give falls back to other", async () => {
    class Terse extends PolishRecord {
      static {
        this.errorMessages({ tooShort: { one: "1 znak", other: "%{count} znaku" } });
      }
    }

    expect(await nameMessages(needingAtLeast(Terse, 3))).toEqual(["3 znaku"]);
  });

  test("a Model's own default locale wins over its base class's", async () => {
    class EnglishRecord extends Model {
      static override defaultLocale = "en";
    }
    const Person = needingAtLeast(EnglishRecord, 3);
    class PolishPerson extends Person {
      static override defaultLocale = "pl";

      static {
        this.errorMessages({ tooShort: { few: "%{count} znaki", other: "%{count} znaku" } });
      }
    }

    expect(await nameMessages(PolishPerson)).toEqual(["3 znaki"]);
  });

  test("a message's zero form is used for a count of 0, whatever the language's rules", () => {
    class Shelf extends Model.define(attributes) {
      static override table = "shelves";

      static {
        this.errorMessages({
          tooLong: { zero: "must be empty", one: "takes 1 book", other: "takes %{count} books" },
        });
      }
    }
    const shelf = db.model(Shelf).build({});
    shelf.errors.add("name", { type: "tooLong", count: 0 });
    shelf.errors.add("name", { type: "tooLong", count: 2 });

    expect(shelf.errors.get("name")).toEqual(["must be empty", "takes 2 books"]);
  });

  test("a built-in English message keeps English forms under another locale", () => {
    // French counts 0 as one, which would read "maximum is 1 character".
    class Shelf extends Model.define(attributes) {
      static override table = "shelves";
      static override defaultLocale = "fr";
    }
    const shelf = db.model(Shelf).build({});
    shelf.errors.add("name", { type: "tooLong", count: 0 });

    expect(shelf.errors.get("name")).toEqual(["is too long (maximum is 0 characters)"]);
  });

  test("a scope can't be named defaultLocale", () => {
    class Shelf extends Model.define(attributes) {
      static override table = "shelves";
      static override defaultLocale = this.scope((q) => q) as never;
    }

    expect(() => db.model(Shelf)).toThrow(
      'Shelf declares a scope "defaultLocale", which is the name of a Relation method or a Model static; rename the scope',
    );
  });

  test.each([
    ["a malformed", "pl_PL"],
    ["an unsupported", "xx"],
  ])("%s default locale is InvalidModel when the Model is first used", (_kind, locale) => {
    class Shelf extends Model.define(attributes) {
      static override table = "shelves";
      static override defaultLocale = locale;
    }

    expect(() => db.model(Shelf)).toThrow(
      new InvalidModel(
        `Shelf's defaultLocale "${locale}" isn't a language this runtime has plural rules for; ` +
          'use a BCP 47 tag such as "pl" or "pt-BR"',
      ),
    );
  });
});

describe("the types of a message's plural forms", () => {
  test("a message can give every plural form", () => {
    expectTypeOf({
      zero: "a",
      one: "b",
      two: "c",
      few: "d",
      many: "e",
      other: "f",
    } as const).toExtend<ErrorMessage>();
  });

  test("a message without other, or with a form no language has, is a compile error", () => {
    // @ts-expect-error other is required.
    const withoutOther: ErrorMessage = { one: "a", few: "b" };
    // @ts-expect-error "several" isn't a plural form.
    const unknownForm: ErrorMessage = { several: "a", other: "b" };

    expect([withoutOther, unknownForm]).toHaveLength(2);
  });
});
