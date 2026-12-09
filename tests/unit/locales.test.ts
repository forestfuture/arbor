// Error messages in the locale `withLocale` chooses for the code it runs (#211).
import { describe, expect, test } from "vite-plus/test";
import { ArborError, InvalidModel, Model, withLocale } from "../../packages/arbor/src/index.ts";
import { connect } from "../../packages/arbor/src/adapters/d1/index.ts";

// No D1 needed: none of these validations asks it anything.
const db = connect({} as never);

const attributes = { id: "integer", name: "string" } as const;

class ApplicationRecord extends Model {
  static {
    this.errorMessages({ blank: "is required", taken: "is already in use" });
    this.errorMessages(
      {
        blank: "jest wymagane",
        tooShort: {
          one: "jest za krótkie (minimum to 1 znak)",
          few: "jest za krótkie (minimum to %{count} znaki)",
          many: "jest za krótkie (minimum to %{count} znaków)",
          other: "jest za krótkie (minimum to %{count} znaku)",
        },
      },
      { locale: "pl" },
    );
    this.humanAttributeNames({ createdAt: "Signed up" });
    this.humanAttributeNames({ name: "Imię" }, { locale: "pl" });
  }
}

class Person extends ApplicationRecord.define(attributes) {
  static override table = "people";

  static {
    this.validates("name", { presence: true });
  }
}

/** Messages in Polish only for a Person's name. */
class PolishNamedPerson extends Person {
  static {
    this.errorMessages({ attributes: { name: { blank: "musi być podane" } } }, { locale: "pl" });
  }
}

/** A person with no name, once validated. */
async function nameless(model: typeof Person = Person) {
  const person = db.model(model).build({});
  await person.isValid();
  return person;
}

describe("messages in the locale withLocale chooses", () => {
  test("a message reads in the locale withLocale runs the code in", async () => {
    const person = await nameless();

    expect(await withLocale("pl", () => person.errors.fullMessages())).toEqual([
      "Imię jest wymagane",
    ]);
  });

  test("outside withLocale, a message reads in the default locale", async () => {
    const person = await nameless();

    expect(person.errors.fullMessages()).toEqual(["Name is required"]);
  });

  test("a message reads in the locale current when it's read, not when it was added", async () => {
    const person = await withLocale("pl", () => nameless());

    expect(person.errors.fullMessages()).toEqual(["Name is required"]);
  });

  test("a message the locale lacks reads in the default locale", async () => {
    const person = db.model(Person).build({});
    person.errors.add("name", { type: "taken" });

    expect(await withLocale("pl", () => person.errors.get("name"))).toEqual(["is already in use"]);
  });

  test("a message neither locale has reads in the built-in English", async () => {
    const person = db.model(Person).build({});
    person.errors.add("name", { type: "invalid" });

    expect(await withLocale("pl", () => person.errors.get("name"))).toEqual(["is invalid"]);
  });

  test("a Model's message in the locale wins over its base class's", async () => {
    const person = await nameless(PolishNamedPerson);

    expect(await withLocale("pl", () => person.errors.get("name"))).toEqual(["musi być podane"]);
  });

  test("a base class's message in the locale wins over a Model's in the default locale", async () => {
    class EnglishNamedPerson extends Person {
      static {
        this.errorMessages({ attributes: { name: { blank: "needs a name" } } });
      }
    }
    const person = await nameless(EnglishNamedPerson);

    expect(await withLocale("pl", () => person.errors.get("name"))).toEqual(["jest wymagane"]);
  });

  test("an attribute's name reads in the locale, else the default locale's, else in words", async () => {
    expect(await withLocale("pl", () => Person.humanAttributeName("name"))).toBe("Imię");
    expect(await withLocale("pl", () => Person.humanAttributeName("createdAt"))).toBe("Signed up");
    expect(await withLocale("pl", () => Person.humanAttributeName("updatedAt"))).toBe("Updated at");
  });

  test.each([
    [3, "Imię jest za krótkie (minimum to 3 znaki)"],
    [5, "Imię jest za krótkie (minimum to 5 znaków)"],
  ])("a count of %i reads in the locale's plural form", async (count, message) => {
    const person = db.model(Person).build({});
    person.errors.add("name", { type: "tooShort", count });

    expect(await withLocale("pl", () => person.errors.fullMessages())).toEqual([message]);
  });

  test("a region's locale falls back to its language's messages", async () => {
    class PortugueseRecord extends Person {
      static {
        this.errorMessages({ blank: "é obrigatório" }, { locale: "pt" });
        this.errorMessages({ taken: "já está em uso" }, { locale: "pt-BR" });
      }
    }
    const record = await nameless(PortugueseRecord);
    record.errors.add("name", { type: "taken" });

    expect(await withLocale("pt-BR", () => record.errors.get("name"))).toEqual([
      "é obrigatório",
      "já está em uso",
    ]);
  });

  test("a locale matches whatever the case of its tag", async () => {
    class LowercaseRecord extends Person {
      static {
        this.errorMessages({ blank: "é obrigatório" }, { locale: "pt-br" });
      }
    }
    const record = await nameless(LowercaseRecord);

    expect(await withLocale("pt-BR", () => record.errors.get("name"))).toEqual(["é obrigatório"]);
  });

  test.each([
    ["a malformed", "pl_PL"],
    ["an unsupported", "xx"],
  ])("%s locale is an error from withLocale, before it runs its code", async (_kind, locale) => {
    let ran = false;

    await expect(withLocale(locale, () => (ran = true))).rejects.toThrow(
      new ArborError(
        `withLocale's locale "${locale}" isn't a language this runtime has plural rules for; ` +
          'use a BCP 47 tag such as "pl" or "pt-BR"',
      ),
    );
    expect(ran).toBe(false);
  });

  test("an errorMessages call's unknown locale is InvalidModel when it's declared", () => {
    expect(
      () =>
        class Shelf extends Model {
          static {
            this.errorMessages({ blank: "?" }, { locale: "pl_PL" });
          }
        },
    ).toThrow(
      new InvalidModel(
        `Shelf's errorMessages locale "pl_PL" isn't a language this runtime has plural rules for; ` +
          'use a BCP 47 tag such as "pl" or "pt-BR"',
      ),
    );
  });

  test("a humanAttributeNames call's unknown locale is InvalidModel when it's declared", () => {
    expect(
      () =>
        class Shelf extends Model {
          static {
            this.humanAttributeNames({}, { locale: "xx" });
          }
        },
    ).toThrow(
      new InvalidModel(
        `Shelf's humanAttributeNames locale "xx" isn't a language this runtime has plural rules for; ` +
          'use a BCP 47 tag such as "pl" or "pt-BR"',
      ),
    );
  });

  test("a call without a locale is in the default locale of the Model that reads it", async () => {
    class EnglishRecord extends Model {
      static {
        this.errorMessages({ blank: "is required" });
      }
    }
    class Shelf extends EnglishRecord.define(attributes) {
      static override table = "shelves";
      static override defaultLocale = "pl";

      static {
        this.validates("name", { presence: true });
      }
    }
    const shelf = db.model(Shelf).build({});
    await shelf.isValid();

    expect(shelf.errors.get("name")).toEqual(["is required"]);
  });

  test("toArray gives each message in the locale", async () => {
    const person = await nameless();

    expect(await withLocale("pl", () => person.errors.toArray())).toEqual([
      { attribute: "name", type: "blank", message: "jest wymagane" },
    ]);
  });

  test("a nested withLocale's locale wins inside it, and the outer one's after", async () => {
    const person = await nameless();

    const read = await withLocale("pl", async () => {
      const inner = await withLocale("en", () => person.errors.get("name"));
      return [...inner, ...person.errors.get("name")];
    });

    expect(read).toEqual(["is required", "jest wymagane"]);
  });
});
