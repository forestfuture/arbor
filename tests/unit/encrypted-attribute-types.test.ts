/* oxlint-disable typescript/no-unsafe-declaration-merging -- the interface stands in for the
   declaration arbor schema generates, which merges from another file. */
// What the compiler refuses of an encrypted attribute (#651): the specs it can't be in, and the queries its ciphertext can't answer.
import { describe, expectTypeOf, test } from "vite-plus/test";
import {
  contains,
  defineType,
  gt,
  Model,
  type Relation,
  type TableAttributes,
} from "../../packages/arbor/src/index.ts";

const phone = defineType({
  storedAs: "string",
  cast: (input) => input as { digits: string },
  serialize: (value) => value.digits,
  deserialize: (digits) => ({ digits }),
});

class Contact extends Model.define({
  id: { type: "integer", null: false },
  name: "string",
  email: { type: "string", encrypted: { deterministic: true } },
  ssn: { type: "string", encrypted: true },
  pin: { type: "string", null: false, encrypted: {} },
  phone: { type: phone, encrypted: true },
}) {
  static table = "contacts";
}

const columns = {
  id: { type: "integer", null: false },
  name: "string",
  email: "string",
  ssn: "string",
} as const;

class Generated extends Model {
  static override attributes = {
    email: { encrypted: { deterministic: true } },
    ssn: { encrypted: true },
  } as const;
}
interface Generated extends TableAttributes<typeof columns, (typeof Generated)["attributes"]> {}

describe("an encrypted attribute, typed", () => {
  test("holds its plain value", () => {
    expectTypeOf<Contact["ssn"]>().toEqualTypeOf<string | null>();
    expectTypeOf<Contact["pin"]>().toEqualTypeOf<string>();
    expectTypeOf<Contact["phone"]>().toEqualTypeOf<{ digits: string } | null>();
    expectTypeOf<Generated["email"]>().toEqualTypeOf<string | null>();
  });

  test("is matched only as its ciphertext can be", () => {
    // Type-checked, never run: these would query.
    const typed = () => {
      Contact.where({ email: "jane@example.com" });
      Contact.where({ email: ["jane@example.com", null] });
      Contact.where({ ssn: null });
      Generated.where({ email: "jane@example.com", ssn: null });
      // @ts-expect-error encrypted differently each time, only null matches
      Contact.where({ ssn: "123-45-6789" });
      // @ts-expect-error nor does a list of values
      Contact.where({ ssn: ["123-45-6789"] });
      // @ts-expect-error {} is encrypted differently each time too
      Contact.where({ pin: "1234" });
      // @ts-expect-error as is a generated Model's
      Generated.where({ ssn: "123-45-6789" });
      // @ts-expect-error ciphertext has no order
      Contact.where({ email: gt("a") });
      // @ts-expect-error and no text to match
      Contact.where({ email: contains("a") });
      // @ts-expect-error
      Contact.order({ email: "asc" });
      // @ts-expect-error
      Generated.order({ ssn: "asc" });
      void Contact.group("email").count();
      // @ts-expect-error
      void Contact.group("ssn").count();
      // @ts-expect-error
      void Contact.minimum("email");
      void Contact.minimum("name");
    };
    expectTypeOf(typed).toBeFunction();
  });

  test("is listed, or found and made, only where its ciphertext can be compared", () => {
    const typed = () => {
      Contact.inOrderOf("name", ["Jane"]);
      // @ts-expect-error ciphertext has no order
      Contact.inOrderOf("email", ["jane@example.com"]);
      // @ts-expect-error
      Contact.all().inOrderOf("ssn", ["123-45-6789"]);
      void Contact.upsert({ email: "jane@example.com" }, { uniqueBy: "email" });
      void Contact.findOrCreateBy({ email: "jane@example.com", ssn: null });
      // @ts-expect-error it would never be found
      void Contact.findOrCreateBy({ ssn: "123-45-6789" });
      // @ts-expect-error
      void Generated.findOrInitializeBy({ ssn: "123-45-6789" });
    };
    expectTypeOf(typed).toBeFunction();
  });

  test("leaves code generic over a Model's records as it was", () => {
    class User extends Model.define({ id: { type: "integer", null: false }, name: "string" }) {
      static table = "users";
    }
    const typed = <M extends Model>(
      relation: Relation<M>,
      row: NonNullable<Parameters<Relation<M>["create"]>[0]>,
    ) => {
      void relation.findOrCreateBy(row);
      void relation.findOrInitializeBy(row);
    };
    const named = <M extends User>(
      relation: Relation<M>,
      row: NonNullable<Parameters<Relation<M>["create"]>[0]>,
    ) => {
      void relation.upsert(row, { uniqueBy: "name" });
      relation.inOrderOf("name", []);
    };
    expectTypeOf(typed).toBeFunction();
    expectTypeOf(named).toBeFunction();
  });

  test("is set to any value", () => {
    const typed = () => {
      void Contact.updateAll({ ssn: "123-45-6789", email: "jane@example.com" });
      void Contact.create({ ssn: "123-45-6789", pin: "1234" });
    };
    expectTypeOf(typed).toBeFunction();
  });

  test("is stored as a string, and isn't an enum or virtual", () => {
    const typed = () => {
      // @ts-expect-error only a string is encrypted
      Model.define({ pin: { type: "integer", encrypted: true } });
      // @ts-expect-error not a uuid
      Model.define({ pin: { type: "uuid", encrypted: true } });
      // @ts-expect-error not an enum
      Model.define({ plan: { type: "string", enum: ["free"], encrypted: true } });
      // @ts-expect-error not one without a column
      Model.define({ code: { type: "string", virtual: true, encrypted: true } });
      // @ts-expect-error its options are `deterministic` and `allowUnencrypted`
      Model.define({ ssn: { type: "string", encrypted: { key: "x" } } });
    };
    expectTypeOf(typed).toBeFunction();
  });
});
