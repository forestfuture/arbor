// Error messages in the locale `withLocale` chooses for the code it runs (#211).
import { describe, expect, test } from "vite-plus/test";
import { Model, withLocale } from "../../packages/arbor/src/index.ts";
import { connect } from "../../packages/arbor/src/adapters/d1/index.ts";

// No D1 needed: none of these validations asks it anything.
const db = connect({} as never);

const attributes = { id: "integer", name: "string" } as const;

class ApplicationRecord extends Model {
  static {
    this.errorMessages({ blank: "is required" });
    this.errorMessages({ blank: "jest wymagane" }, { locale: "pl" });
  }
}

class Person extends ApplicationRecord.define(attributes) {
  static override table = "people";

  static {
    this.validates("name", { presence: true });
  }
}

/** A person with no name, once validated. */
async function nameless() {
  const person = db.model(Person).build({});
  await person.isValid();
  return person;
}

describe("messages in the locale withLocale chooses", () => {
  test("a message reads in the locale withLocale runs the code in", async () => {
    const person = await nameless();

    expect(await withLocale("pl", () => person.errors.fullMessages())).toEqual([
      "Name jest wymagane",
    ]);
  });

  test("outside withLocale, a message reads in the default locale", async () => {
    const person = await nameless();

    expect(person.errors.fullMessages()).toEqual(["Name is required"]);
  });
});
