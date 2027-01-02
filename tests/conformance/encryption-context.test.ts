// An encrypted attribute's context (#1005): a name the app gives it, for a key of its own, so that a ciphertext copied from another column doesn't decrypt there.
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { DecryptionFailed } from "../../packages/arbor/src/index.ts";
import {
  Contact,
  LabeledContact,
  PlainContact,
  RelabelingContact,
  RelabelingRotatedContact,
} from "../support/encrypted-contacts.ts";
import { openHarness, type Harness } from "../support/harness.ts";

const ssn = "123-45-6789";
const jane = "jane@example.com";

describe("an encrypted attribute's context", () => {
  let harness: Harness;
  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeEach(() => harness.reset("contacts"));
  const db = () => harness.connect();
  const labeled = () => db().model(LabeledContact);
  const relabeling = () => db().model(RelabelingContact);
  const stored = () => db().model(PlainContact);

  test("encrypts and reads its values, and matches a deterministic one's", async () => {
    await labeled().create({ ssn, email: jane });

    const found = await labeled().findByOrThrow({ email: jane });

    expect([found.ssn, found.email]).toEqual([ssn, jane]);
    expect(await stored().where({ email: jane }).count()).toBe(0);
    expect(await found.encrypt()).toBe(false);
  });

  test("keeps a ciphertext from another column from decrypting", async () => {
    const { id } = await labeled().create({ ssn, email: jane });
    const row = await stored().find(id);

    await row.update({ email: row.ssn });

    const refusal = new DecryptionFailed(
      'LabeledContact: no encryption key decrypts "email"; was the key that encrypted it removed from encryptionKey, or its context changed?',
    );
    await expect(labeled().find(id)).rejects.toThrow(refusal);
  });

  test("keeps one from an attribute with no context from decrypting, and the other way", async () => {
    await db().model(Contact).create({ ssn });
    await expect(labeled().first()).rejects.toThrow(DecryptionFailed);

    await harness.reset("contacts");
    await labeled().create({ ssn });
    await expect(db().model(Contact).first()).rejects.toThrow(DecryptionFailed);
  });

  test("encrypts equal values alike only for attributes that share it", async () => {
    await labeled().create({ name: jane, email: jane });
    await db().model(Contact).create({ email: jane });

    const [shared, without] = await stored().order({ id: "asc" }).toArray();

    expect(shared!.name).toBe(shared!.email);
    expect(shared!.email).not.toBe(without!.email);
  });

  describe("added to an attribute that has rows", () => {
    test("reads and matches the older rows and the new ones", async () => {
      await db().model(Contact).create({ ssn, email: jane });
      await relabeling().create({ ssn, email: jane });

      expect(await relabeling().where({ email: jane }).pluck("ssn")).toEqual([ssn, ssn]);
      expect(await relabeling().whereNot({ email: jane }).count()).toBe(0);
      expect(await relabeling().group("email").count()).toEqual(new Map([[jane, 2]]));
      expect(await labeled().where({ email: jane }).count()).toBe(1);
    });

    test("is the one encrypt() moves each row to, so the older can go", async () => {
      await db().model(Contact).create({ ssn, email: jane });
      await expect(labeled().first()).rejects.toThrow(DecryptionFailed);
      const record = await relabeling().firstOrThrow();

      expect(await record.encrypt()).toBe(true);

      expect((await labeled().findByOrThrow({ email: jane })).ssn).toBe(ssn);
      expect(await (await relabeling().firstOrThrow()).encrypt()).toBe(false);
    });

    test("is matched under every key and context during a key's rotation", async () => {
      const emails = [jane, "sam@example.com", "kim@example.com"];
      await db().model(Contact).create({ email: emails[0]! });
      await relabeling().create({ email: emails[1]! });
      const both = () => db().model(RelabelingRotatedContact);
      await both().create({ email: emails[2]! });

      expect(await both().where({ email: emails }).count()).toBe(3);

      const moved: boolean[] = [];
      for await (const contact of both().findEach()) {
        moved.push(await contact.encrypt());
      }
      expect(moved).toEqual([true, true, false]);
      await expect(relabeling().first()).rejects.toThrow(DecryptionFailed);
    });
  });
});
