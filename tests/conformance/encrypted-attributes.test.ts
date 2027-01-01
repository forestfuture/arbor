/* oxlint-disable typescript/no-unsafe-declaration-merging -- each interface stands in for the
   declarations arbor schema generates, which merge from another file: the accessors they
   type are defined when the Model's attributes resolve. */
// Encrypted attributes (#651): kept as ciphertext in their column, and read as plain text.
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { Model, type TableAttributes } from "../../packages/arbor/src/index.ts";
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

const schema = {
  adapter: d1({ binding: "DB" }),
  tables: { contacts: { attributes: contacts, primaryKey: "id" } },
  models: { Contact: "contacts" },
} as const;

const key = "an-encryption-key-of-at-least-32-bytes";

abstract class ApplicationRecord extends Model {
  static override schema = schema;
  static override encryptionKey() {
    return key;
  }
}

class Contact extends ApplicationRecord {
  static override attributes = { ssn: { encrypted: true } } as const;
}
interface Contact extends TableAttributes<typeof contacts, (typeof Contact)["attributes"]> {}

describe("an encrypted attribute", () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeEach(() => harness.reset("contacts"));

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
});
