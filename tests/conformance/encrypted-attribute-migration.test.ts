// Encrypting the rows a table already has (#651): reading the ones written as plain text with allowUnencrypted, and encrypting each again under the first key with record.encrypt().
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import {
  DecryptionFailed,
  Model,
  ReadonlyRecord,
  RecordNotSaved,
} from "../../packages/arbor/src/index.ts";
import {
  Contact,
  MigratingContact,
  PlainContact,
  RetiredKeyContact,
  RotatedContact,
} from "../support/encrypted-contacts.ts";
import { openHarness, type Harness } from "../support/harness.ts";

const ssn = "123-45-6789";
const jane = "jane@example.com";
const sam = "sam@example.com";

describe("encrypting a table's rows", () => {
  let harness: Harness;
  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeEach(() => harness.reset("contacts"));
  const db = () => harness.connect();
  const plain = () => db().model(PlainContact);
  const migrating = () => db().model(MigratingContact);

  describe("with allowUnencrypted", () => {
    test("reads plain text as it is, and ciphertext decrypted", async () => {
      await plain().create({ name: "Jane", email: jane, ssn });
      await db().model(Contact).create({ name: "Sam", email: sam, ssn });

      expect(await migrating().order({ name: "asc" }).pluck("email", "ssn")).toEqual([
        [jane, ssn],
        [sam, ssn],
      ]);
    });

    test("matches a deterministic attribute either way", async () => {
      await plain().create({ name: "Jane", email: jane });
      await db().model(Contact).create({ name: "Sam", email: sam });

      expect((await migrating().findBy({ email: jane }))?.name).toBe("Jane");
      expect((await migrating().findBy({ email: sam }))?.name).toBe("Sam");
      expect(
        await migrating()
          .where({ email: [jane, sam] })
          .count(),
      ).toBe(2);
      expect(await migrating().whereNot({ email: jane }).pluck("name")).toEqual(["Sam"]);
    });

    test("never matches ciphertext given as the value, whatever its case", async () => {
      await migrating().create({ name: "Jane", email: jane });
      const [stolen] = await plain().pluck("email");
      const given = [stolen!, stolen!.replace("arbor1d.", "ARBOR1D.")];

      expect(await migrating().where({ email: given }).count()).toBe(0);
      expect(await Promise.all(given.map((email) => migrating().findBy({ email })))).toEqual([
        null,
        null,
      ]);
    });

    test("matches plain text's letter case exactly, as ciphertext's is", async () => {
      await plain().create({ name: "Jane", email: jane });

      expect(await migrating().findBy({ email: "Jane@example.com" })).toBeNull();
      expect(await migrating().whereNot({ email: "Jane@example.com" }).count()).toBe(1);
      expect(
        await migrating()
          .where({ email: [null, jane] })
          .pluck("name"),
      ).toEqual(["Jane"]);
    });

    test("encrypts what it writes", async () => {
      await migrating().create({ email: jane, ssn });

      expect((await db().model(Contact).findByOrThrow({ email: jane })).ssn).toBe(ssn);
    });

    test("still refuses ciphertext no key decrypts", async () => {
      await db().model(RetiredKeyContact).create({ ssn });

      await expect(migrating().first()).rejects.toThrow(DecryptionFailed);
    });

    test("never takes a later form of ciphertext for plain text", async () => {
      const later = "arbor2d.AAECAwQFBgc";
      await plain().create({ name: "Jane", email: later });
      const newer = new DecryptionFailed(
        'MigratingContact: "email" starts as ciphertext does, in a form this version of Arbor can\'t read; did a later version write it?',
      );

      await expect(migrating().first()).rejects.toThrow(newer);
      expect(await migrating().where({ email: later }).count()).toBe(0);
      const [partial] = await migrating().select("name").toArray();
      await expect(partial!.encrypt()).rejects.toThrow(newer);
      expect(await plain().pluck("email")).toEqual([later]);
    });
  });

  describe("record.encrypt()", () => {
    test("encrypts a row written as plain text", async () => {
      const { id } = await plain().create({ email: jane, ssn });
      const contact = await migrating().find(id);

      expect(await contact.encrypt()).toBe(true);

      const encrypted = await db().model(Contact).find(id);
      expect([encrypted.email, encrypted.ssn]).toEqual([jane, ssn]);
      expect(await contact.encrypt()).toBe(false);
    });

    test("encrypts a row under the first key, so the older one can go", async () => {
      const { id } = await db().model(Contact).create({ email: jane, ssn });
      await expect(db().model(RetiredKeyContact).find(id)).rejects.toThrow(DecryptionFailed);

      for await (const contact of db().model(RotatedContact).findEach()) await contact.encrypt();

      expect((await db().model(RetiredKeyContact).findByOrThrow({ email: jane })).ssn).toBe(ssn);
      const again: boolean[] = [];
      for await (const contact of db().model(RotatedContact).findEach()) {
        again.push(await contact.encrypt());
      }
      expect(again).toEqual([false]);
    });

    test("finds what's left to encrypt after the record is saved, or loaded without it", async () => {
      const { id } = await db().model(Contact).create({ name: "Jane", email: jane, ssn });
      const saved = await db().model(RotatedContact).find(id);
      await saved.update({ name: "Jane Lee" });

      expect(await saved.encrypt()).toBe(true);

      expect((await db().model(RetiredKeyContact).find(id)).ssn).toBe(ssn);
      const [partial] = await db().model(RotatedContact).select("name").toArray();
      expect(await partial!.encrypt()).toBe(false);
    });

    test("leaves the record's changes, its other attributes and updatedAt alone", async () => {
      const { id } = await db().model(Contact).create({ name: "Jane", email: jane, ssn });
      const before = await plain().find(id);
      const contact = await db().model(RotatedContact).find(id);
      contact.ssn = "987-65-4321";
      contact.name = "Jane Lee";

      expect(await contact.encrypt()).toBe(true);

      expect(contact.changes()).toEqual({
        name: ["Jane", "Jane Lee"],
        ssn: [ssn, "987-65-4321"],
      });
      const stored = await db().model(RetiredKeyContact).find(id);
      expect([stored.name, stored.ssn]).toEqual(["Jane", ssn]);
      expect(stored.updatedAt).toEqual(before.updatedAt);
      await contact.save();
      expect((await db().model(RetiredKeyContact).find(id)).ssn).toBe("987-65-4321");
    });

    test("never overwrites a value written since it was loaded, and says there's more to do", async () => {
      const { id } = await plain().create({ email: jane, ssn: "abc" });
      const contact = await migrating().find(id);
      await plain().where({ id }).updateAll({ ssn: "ABC" });

      expect(await contact.encrypt()).toBe(true);

      expect((await plain().find(id)).ssn).toBe("ABC");
      const [reloaded] = await migrating().toArray();
      expect(await reloaded!.encrypt()).toBe(true);
      expect((await db().model(Contact).find(id)).ssn).toBe("ABC");
    });

    test("leaves NULL alone", async () => {
      const contact = await migrating().create({ name: "Jane" });

      expect(await contact.encrypt()).toBe(false);
    });

    test("has nothing to do for a row that's gone", async () => {
      const contact = await migrating().create({ name: "Jane", ssn });
      await migrating().where({ id: contact.id }).deleteAll();

      expect(await contact.encrypt()).toBe(false);
    });

    test("is refused on a new record", async () => {
      await expect(migrating().build({ ssn }).encrypt()).rejects.toThrow(RecordNotSaved);
    });

    test("is refused on a read-only record", async () => {
      await migrating().create({ ssn });
      const [contact] = await migrating().readonly().toArray();

      await expect(contact!.encrypt()).rejects.toThrow(ReadonlyRecord);
    });

    test("is refused on a Model with nothing encrypted", async () => {
      const contact: Model = await plain().create({ ssn });

      await expect(contact.encrypt()).rejects.toThrow(
        new TypeError("PlainContact has no encrypted attributes, so encrypt has nothing to write"),
      );
    });
  });
});
