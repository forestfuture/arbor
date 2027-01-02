// Declaring an encrypted attribute (#651): the types and keys it can't go with, and the declarations that would compare its ciphertext, each refused. No database.
import { describe, expect, test } from "vite-plus/test";
import {
  belongsTo,
  defineSchema,
  defineType,
  hasMany,
  InvalidModel,
  Model,
  type ModelClass,
} from "../../packages/arbor/src/index.ts";
import { connect, d1 } from "../../packages/arbor/src/adapters/d1/index.ts";

const db = connect({} as never);
const id = { type: "integer", null: false } as const;

/** A Model of `attributes`, past the types. */
function contactWith(attributes: object, primaryKey = "id"): ModelClass {
  class Contact extends Model.define({ id, ...(attributes as {}) }) {
    static table = "contacts";
    static override primaryKey = primaryKey;
  }
  return Contact;
}

const problemOf = (attributes: object, primaryKey?: string) => () =>
  db.model(contactWith(attributes, primaryKey) as never);

const storedAs = (type: "string" | "integer") =>
  defineType({
    storedAs: type,
    cast: (input) => input as never,
    serialize: (value) => value,
    deserialize: (stored) => stored as never,
  });

describe("an encrypted attribute's declaration", () => {
  test("takes a string, and a custom type stored as one", () => {
    expect(problemOf({ ssn: { type: "string", encrypted: true } })).not.toThrow();
    expect(problemOf({ ssn: { type: storedAs("string"), encrypted: true } })).not.toThrow();
  });

  test("refuses a type that isn't stored as a string", () => {
    const because = "so it can't have encrypted: only an attribute stored as a string is encrypted";

    for (const type of ["integer", "uuid", "json", "binary", "datetime", "decimal"]) {
      expect(problemOf({ pin: { type, encrypted: true } })).toThrow(
        new InvalidModel(`Contact.pin is "${type}", ${because}`),
      );
    }
    expect(problemOf({ pin: { type: storedAs("integer"), encrypted: true } })).toThrow(
      new InvalidModel(`Contact.pin is a custom type, ${because}`),
    );
  });

  test("refuses an enum, a virtual attribute and a secure password", () => {
    const string = { type: "string", encrypted: true };

    expect(problemOf({ plan: { ...string, enum: ["free", "paid"] } })).toThrow(
      new InvalidModel("Contact.plan has both encrypted and an enum; keep one"),
    );
    expect(problemOf({ code: { ...string, virtual: true } })).toThrow(
      new InvalidModel("Contact.code has both encrypted and virtual; keep one"),
    );
    expect(problemOf({ password: { ...string, securePassword: true } })).toThrow(InvalidModel);
  });

  test("refuses an option it doesn't know", () => {
    expect(problemOf({ ssn: { type: "string", encrypted: { key: "x" } } })).toThrow(
      new InvalidModel(
        'Contact.ssn has encrypted {"key":"x"}; use true, or { deterministic?, allowUnencrypted?, context? }, whose context is a name of 1 to 200 characters, or a list of them and null',
      ),
    );
  });

  test("takes a context, or a list of them where null is none", () => {
    const withContext = (context: unknown) =>
      problemOf({ ssn: { type: "string", encrypted: { context } } });

    const longest = "😀".repeat(200);
    for (const context of ["users.ssn", ["a", null], [null, "a"], longest, undefined]) {
      expect(withContext(context)).not.toThrow();
    }
    const halfACharacter = "a\ud83d";
    for (const context of [
      "",
      null,
      1,
      `${longest}x`,
      halfACharacter,
      [],
      [""],
      [undefined],
      [["users.ssn"]],
    ]) {
      expect(withContext(context)).toThrow(InvalidModel);
    }
  });

  test("refuses the primary key", () => {
    const code = { type: "string", encrypted: { deterministic: true }, null: false };

    expect(problemOf({ code }, "code")).toThrow(
      new InvalidModel("Contact's primaryKey \"code\" is encrypted, and a key can't be"),
    );
  });

  test("refuses an association's keys", () => {
    const encrypted = { type: "string", encrypted: { deterministic: true } } as const;
    class Account extends Model.define({
      id: { type: "string", null: false },
      ownerId: encrypted,
    }) {
      static table = "accounts";
      owner = belongsTo(Account);
      owned = hasMany(Account, { foreignKey: "ownerId" });
    }

    expect(() => db.model(Account).includes("owner")).toThrow(
      new InvalidModel(
        'Account association "owner" links by Account.ownerId, which is encrypted, and a key can\'t be',
      ),
    );
  });

  describe("where it has no effect", () => {
    const tables = {
      contacts: { attributes: { id, ssn: "string", pin: "string" }, primaryKey: "id" },
    } as const;
    abstract class ApplicationRecord extends Model {
      static override schema = defineSchema({
        adapter: d1({ binding: "DB" }),
        tables,
        models: { Contact: "contacts" },
      });
    }
    class Contact extends ApplicationRecord {
      static override attributes: Record<string, { encrypted: true | { deterministic: true } }> = {
        ssn: { encrypted: true },
      };
    }
    const refusal = (model: string, name: string, declaredOn = model) =>
      new InvalidModel(
        `${declaredOn}'s static attributes declare "${name}" encrypted, but ${model} doesn't read them: a subclass has its parent's attributes, Model.define the ones it's given, and a Model's own replace its base class's; declare it there`,
      );

    test("is refused on a subclass of a generated Model", () => {
      class Admin extends Contact {
        static override attributes = { pin: { encrypted: true } } as const;
      }
      class SuperAdmin extends Admin {}

      expect(() => db.model(Admin)).toThrow(refusal("Admin", "pin"));
      expect(() => db.model(SuperAdmin)).toThrow(refusal("SuperAdmin", "pin", "Admin"));
    });

    test("is refused when a subclass would encrypt it another way", () => {
      class Admin extends Contact {
        static override attributes = { ssn: { encrypted: { deterministic: true } } } as const;
      }

      expect(() => db.model(Admin)).toThrow(refusal("Admin", "ssn"));
    });

    test("is refused beside define's own attributes", () => {
      class Person extends Model.define({ id, ssn: "string" }) {
        static table = "people";
        static override attributes = { ssn: { encrypted: true } } as const;
      }

      expect(() => db.model(Person)).toThrow(refusal("Person", "ssn"));
    });

    test("is refused on a base class whose Model replaces its attributes", () => {
      abstract class Base extends ApplicationRecord {
        static override abstract = true;
        static override attributes: Record<string, object> = { ssn: { encrypted: true } };
      }
      const contactWith = (attributes: Record<string, object>) => {
        class Contact extends Base {
          static override attributes = attributes;
        }
        return () => db.model(Contact);
      };

      expect(contactWith({ pin: { null: true } })).toThrow(refusal("Contact", "ssn", "Base"));
      expect(contactWith({ ssn: { encrypted: undefined } })).toThrow(
        refusal("Contact", "ssn", "Base"),
      );
      expect(contactWith({ ssn: { encrypted: false } })).not.toThrow();
      expect(contactWith(Base.attributes)).not.toThrow();
    });

    test("is refused from a getter, and for a name that isn't an attribute", () => {
      class Admin extends Contact {
        static override get attributes() {
          return { pin: { encrypted: true } } as never;
        }
      }
      class Owner extends Contact {
        static override attributes = { social: { encrypted: true } } as const;
      }

      expect(() => db.model(Admin)).toThrow(refusal("Admin", "pin"));
      expect(() => db.model(Owner)).toThrow(refusal("Owner", "social"));
    });

    test("is refused when a subclass would allow plain text its parent doesn't", () => {
      class Admin extends Contact {
        static override attributes: Record<string, { encrypted: any }> = {
          ssn: { encrypted: { allowUnencrypted: true } },
        };
      }

      expect(() => db.model(Admin)).toThrow(refusal("Admin", "ssn"));
    });

    test("is refused when a subclass would give it another context", () => {
      class Admin extends Contact {
        static override attributes: Record<string, { encrypted: any }> = {
          ssn: { encrypted: { context: "admins.ssn" } },
        };
      }

      expect(() => db.model(Admin)).toThrow(refusal("Admin", "ssn"));
    });

    test("is allowed once the attributes the Model reads say it isn't encrypted", () => {
      abstract class Base extends ApplicationRecord {
        static override abstract = true;
        static override attributes: Record<string, object> = { ssn: { encrypted: true } };
      }
      class Contact extends Base {
        static override attributes = { ssn: { encrypted: false } };
      }
      class Admin extends Contact {
        static override attributes = { pin: { null: true } } as never;
      }

      expect(() => db.model(Admin)).not.toThrow();
    });

    test("is taken from the parent, repeated or not", () => {
      class Admin extends Contact {}
      class Owner extends Contact {
        static override attributes = { ssn: { encrypted: true } } as const;
      }

      expect(() => db.model(Admin)).not.toThrow();
      expect(() => db.model(Owner)).not.toThrow();
    });
  });

  test("refuses a polymorphic association's type", () => {
    class Post extends Model.define({ id }) {
      static table = "posts";
    }
    class Comment extends Model.define({
      id,
      subjectId: "integer",
      subjectType: { type: "string", encrypted: { deterministic: true } },
    }) {
      static table = "comments";
      subject = belongsTo([Post]);
    }

    expect(() => db.model(Comment).includes("subject")).toThrow(
      new InvalidModel(
        'Comment association "subject" links by Comment.subjectType, which is encrypted, and a key can\'t be',
      ),
    );
  });

  test("refuses uniqueness by a value encrypted differently each time, or scoped by one", () => {
    const because =
      "which is encrypted differently each time; declare it encrypted: { deterministic: true }, and call encrypt() on the rows it has";
    class Contact extends Model.define({
      id,
      name: "string",
      ssn: { type: "string", encrypted: true },
    }) {
      static table = "contacts";
    }
    const unique = () =>
      class Unique extends Contact {
        static {
          this.validates("ssn", { uniqueness: true });
        }
      };
    const scoped = () =>
      class Scoped extends Contact {
        static {
          this.validates("name", { uniqueness: { scope: ["ssn"] } });
        }
      };

    expect(unique).toThrow(
      new InvalidModel(`Unique can't validate uniqueness by "ssn", ${because}`),
    );
    expect(scoped).toThrow(
      new InvalidModel(`Scoped can't validate uniqueness by "ssn", ${because}`),
    );
  });

  test("refuses uniqueness that ignores the case of an encrypted value", () => {
    const ignoringCase = () =>
      class Contact extends Model.define({
        id,
        email: { type: "string", encrypted: { deterministic: true } },
      }) {
        static table = "contacts";
        static {
          this.validates("email", { uniqueness: { caseSensitive: false } });
        }
      };

    expect(ignoringCase).toThrow(
      new InvalidModel(
        "Contact can't validate uniqueness of \"email\" ignoring case, since it's encrypted; lowercase it with normalizes instead",
      ),
    );
  });
});
