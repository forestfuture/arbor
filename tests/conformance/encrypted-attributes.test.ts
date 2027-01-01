/* oxlint-disable typescript/no-unsafe-declaration-merging -- each interface stands in for the
   declarations arbor schema generates, which merge from another file: the accessors they
   type are defined when the Model's attributes resolve. */
// Encrypted attributes (#651): kept as ciphertext in their column, and read as plain text.
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import {
  belongsTo,
  DecryptionFailed,
  type EncryptionEnv,
  type EncryptionKeys,
  InvalidModel,
  Model,
  type TableAttributes,
} from "../../packages/arbor/src/index.ts";
import { d1 } from "../../packages/arbor/src/adapters/d1/index.ts";
import { openHarness, type Harness } from "../support/harness.ts";

// A generated schema, as `arbor schema` writes it, for Models built on it.
const contacts = {
  id: { type: "integer", null: false },
  name: "string",
  email: "string",
  ssn: "string",
  address: "string",
  updatedAt: "datetime",
} as const;

const remarks = {
  id: { type: "integer", null: false },
  body: "string",
  userId: "integer",
} as const;

const schema = {
  adapter: d1({ binding: "DB" }),
  tables: {
    contacts: { attributes: contacts, primaryKey: "id" },
    remarks: { attributes: remarks, primaryKey: "id" },
  },
  models: {
    Contact: "contacts",
    Rotated: "contacts",
    RotationStaged: "contacts",
    NewKeyOnly: "contacts",
    FromEnv: "contacts",
    PlainContact: "contacts",
    UniqueContact: "contacts",
    UniqueRotated: "contacts",
    Remark: "remarks",
  },
} as const;

const key = "an-encryption-key-of-at-least-32-bytes";
const newKey = "a-newer-encryption-key-of-32-bytes-or-more";

abstract class ApplicationRecord extends Model {
  static override schema = schema;
  static override encryptionKey(_env: EncryptionEnv): EncryptionKeys {
    return key;
  }
}

class Contact extends ApplicationRecord {
  static override attributes = {
    ssn: { encrypted: true },
    email: { encrypted: { deterministic: true } },
  } as const;
}
interface Contact extends TableAttributes<typeof contacts, (typeof Contact)["attributes"]> {}

// The key rotated: new values take the newer one, and the older one still decrypts.
class Rotated extends Contact {
  static override encryptionKey() {
    return [newKey, undefined, key];
  }
}

// A rotation's first deploy: the newer key is known, and the older one still encrypts.
class RotationStaged extends Contact {
  static override encryptionKey() {
    return [key, newKey];
  }
}

// The rotation finished: the older key is gone.
class NewKeyOnly extends Contact {
  static override encryptionKey() {
    return newKey;
  }
}

// An email only one contact may have.
class UniqueContact extends Contact {
  static {
    this.validates("email", { uniqueness: true });
  }
}
class UniqueRotated extends Rotated {
  static {
    this.validates("email", { uniqueness: true });
  }
}

// A remark by a contact, to join its author from.
class Remark extends ApplicationRecord {
  author = belongsTo(Contact, { foreignKey: "userId" });
}
interface Remark extends TableAttributes<typeof remarks> {}

// The key from the environment, as an app that overrides nothing has it.
class FromEnv extends Contact {
  static override encryptionKey(env: EncryptionEnv) {
    return Model.encryptionKey(env);
  }
}

// The same table, read as it's stored.
class PlainContact extends ApplicationRecord {
  static override table = "contacts";
}
interface PlainContact extends TableAttributes<typeof contacts> {}

describe("an encrypted attribute", () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeEach(() => harness.reset("remarks", "contacts"));

  const db = () => harness.connect();
  /** The one contact's row, as its table holds it. */
  const storedRow = async () => (await harness.exec("SELECT * FROM contacts"))[0]!;

  test("is stored as ciphertext, and reads as plain text", async () => {
    const created = await db().model(Contact).create({ name: "Jane", ssn: "123-45-6789" });

    expect(created.ssn).toBe("123-45-6789");
    expect((await storedRow())["ssn"]).not.toContain("123-45-6789");
    expect((await db().model(Contact).find(created.id)).ssn).toBe("123-45-6789");
  });

  test("is encrypted differently each time, so equal values don't show", async () => {
    await db().model(Contact).create({ name: "Jane", ssn: "123-45-6789" });
    await db().model(Contact).create({ name: "Sam", ssn: "123-45-6789" });

    const [first, second] = await harness.exec("SELECT ssn FROM contacts ORDER BY id");

    expect(first!["ssn"]).not.toBe(second!["ssn"]);
  });

  test("is encrypted again when it's updated", async () => {
    const contact = await db().model(Contact).create({ name: "Jane", ssn: "123-45-6789" });

    await contact.update({ ssn: "987-65-4321" });

    expect((await storedRow())["ssn"]).not.toContain("987-65-4321");
    expect((await contact.reload()).ssn).toBe("987-65-4321");
  });

  test("tracks its changes as plain text", async () => {
    const { id } = await db().model(Contact).create({ name: "Jane", ssn: "123-45-6789" });
    const contact = await db().model(Contact).find(id);

    expect(contact.changes()).toEqual({});
    contact.ssn = "987-65-4321";
    expect(contact.changes()).toEqual({ ssn: ["123-45-6789", "987-65-4321"] });
    contact.restoreAttributes();
    expect(contact.ssn).toBe("123-45-6789");
  });

  test("keeps its ciphertext when a save changes only another attribute", async () => {
    const contact = await db().model(Contact).create({ name: "Jane", ssn: "123-45-6789" });
    const before = (await storedRow())["ssn"];

    await contact.update({ name: "Jane Doe" });

    expect((await storedRow())["ssn"]).toBe(before);
  });

  test("stores null as NULL, and an empty string as ciphertext", async () => {
    const contact = await db().model(Contact).create({ name: "Jane", ssn: null });
    expect((await storedRow())["ssn"]).toBeNull();

    await contact.update({ ssn: "" });

    expect((await storedRow())["ssn"]).not.toBe("");
    expect((await contact.reload()).ssn).toBe("");
  });

  describe("whose key is rotated", () => {
    test("decrypts with the older key, and encrypts with the newer", async () => {
      const old = await db().model(Contact).create({ ssn: "123-45-6789" });

      const contact = await db().model(Rotated).find(old.id);
      expect(contact.ssn).toBe("123-45-6789");
      await contact.update({ ssn: "987-65-4321" });

      expect((await db().model(NewKeyOnly).find(old.id)).ssn).toBe("987-65-4321");
    });

    test("is read by every instance while the newer key is deployed, listed second first", async () => {
      const staged = await db().model(RotationStaged).create({ ssn: "123-45-6789" });
      const switched = await db().model(Rotated).create({ ssn: "987-65-4321" });

      expect((await db().model(Contact).find(staged.id)).ssn).toBe("123-45-6789");
      expect((await db().model(RotationStaged).find(switched.id)).ssn).toBe("987-65-4321");
    });

    test("can't be read once the key it was encrypted with is gone", async () => {
      await db().model(Contact).create({ ssn: "123-45-6789" });

      const reading = db().model(NewKeyOnly).first();

      await expect(reading).rejects.toThrow(DecryptionFailed);
      await expect(reading).rejects.toThrow(
        'NewKeyOnly: no encryption key decrypts "ssn"; was the key that encrypted it removed from encryptionKey?',
      );
    });
  });

  test("can't be read when its ciphertext was changed", async () => {
    await db().model(Contact).create({ ssn: "123-45-6789" });
    const { ssn } = (await storedRow()) as { ssn: string };
    const changed = ssn.slice(0, 20) + (ssn[20] === "A" ? "B" : "A") + ssn.slice(21);
    await harness.exec("UPDATE contacts SET ssn = ?", [changed]);

    await expect(db().model(Contact).first()).rejects.toThrow(DecryptionFailed);
  });

  test("can't be read as plain text that was never encrypted, and doesn't show it", async () => {
    await db().model(PlainContact).create({ ssn: "123-45-6789" });

    const error = await db()
      .model(Contact)
      .first()
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(DecryptionFailed);
    expect((error as Error).message).toBe(
      'Contact: "ssn" holds a value that isn\'t encrypted; encrypt the rows written before it was, with allowUnencrypted until they are',
    );
  });

  describe("whose key comes from the environment", () => {
    afterEach(() => vi.unstubAllEnvs());

    test("takes ARBOR_ENCRYPTION_KEY", async () => {
      vi.stubEnv("ARBOR_ENCRYPTION_KEY", key);

      await db().model(FromEnv).create({ ssn: "123-45-6789" });

      expect((await db().model(Contact).first())?.ssn).toBe("123-45-6789");
    });

    test("needs it set", async () => {
      vi.stubEnv("ARBOR_ENCRYPTION_KEY", undefined);

      const creating = db().model(FromEnv).create({ ssn: "123-45-6789" });

      await expect(creating).rejects.toThrow(InvalidModel);
      await expect(creating).rejects.toThrow(
        "FromEnv has no encryption key: set the ARBOR_ENCRYPTION_KEY environment variable, or override encryptionKey",
      );
    });

    test("needs at least 32 bytes, and never shows a shorter one", async () => {
      vi.stubEnv("ARBOR_ENCRYPTION_KEY", "too-short");

      await expect(db().model(FromEnv).create({ ssn: "123-45-6789" })).rejects.toThrow(
        "FromEnv's encryption key must be a string of at least 32 bytes, such as openssl rand -hex 32 makes",
      );
    });
  });

  describe("encrypted deterministically", () => {
    const jane = "jane@example.com";
    const sam = "sam@example.com";

    test("is found by its value", async () => {
      const contact = await db().model(Contact).create({ name: "Jane", email: jane });
      await db().model(Contact).create({ name: "Sam", email: sam });

      expect((await storedRow())["email"]).not.toContain(jane);
      expect((await db().model(Contact).findBy({ email: jane }))?.id).toBe(contact.id);
      expect(await db().model(Contact).findBy({ email: "kim@example.com" })).toBeNull();
    });

    test("matches a list, null and whereNot as any attribute does", async () => {
      await db().model(Contact).create({ name: "Jane", email: jane });
      await db().model(Contact).create({ name: "Sam", email: sam });
      await db().model(Contact).create({ name: "Kim", email: null });

      const people = db().model(Contact).order({ name: "asc" });

      expect(await people.where({ email: [jane, sam] }).pluck("name")).toEqual(["Jane", "Sam"]);
      expect(await people.where({ email: [jane, null] }).pluck("name")).toEqual(["Jane", "Kim"]);
      expect(await people.where({ email: null }).pluck("name")).toEqual(["Kim"]);
      expect(await people.whereNot({ email: jane }).pluck("name")).toEqual(["Sam"]);
    });

    test("is matched through a join", async () => {
      const contact = await db().model(Contact).create({ name: "Jane", email: jane });
      await db().model(Remark).create({ body: "Hello", userId: contact.id });

      const found = db().model(Remark).joins("author");

      expect(await found.where({ author: { email: jane } }).count()).toBe(1);
      expect(await found.where({ author: { email: sam } }).count()).toBe(0);
    });

    test("gives a record built from a condition its plain text", async () => {
      const contact = await db().model(Contact).findOrCreateBy({ email: jane });
      const again = await db().model(Contact).findOrCreateBy({ email: jane });

      expect(contact.email).toBe(jane);
      expect(again.id).toBe(contact.id);
    });

    test("can be validated as unique", async () => {
      await db().model(UniqueContact).create({ email: jane });

      const second = db().model(UniqueContact).build({ email: jane });

      expect(await second.save()).toBe(false);
      expect(second.errors.fullMessages()).toEqual(["Email has already been taken"]);
    });

    describe("while its key is rotated", () => {
      test("is found under either key", async () => {
        const old = await db().model(Contact).create({ name: "Jane", email: jane });
        const current = await db().model(Rotated).create({ name: "Sam", email: sam });
        const rotated = db().model(Rotated);

        expect((await rotated.findBy({ email: jane }))?.id).toBe(old.id);
        expect((await rotated.findBy({ email: sam }))?.id).toBe(current.id);
        expect(await rotated.where({ email: [jane, sam] }).count()).toBe(2);
        expect(await rotated.whereNot({ email: jane }).pluck("name")).toEqual(["Sam"]);
      });

      test("is validated as unique across both keys", async () => {
        await db().model(Contact).create({ email: jane });

        expect(await db().model(UniqueRotated).build({ email: jane }).save()).toBe(false);
      });
    });
  });
});
