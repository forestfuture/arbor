// Encrypted attributes past a record's own save (#651): bulk writes, fragments and conversions bind ciphertext, plucked and grouped values are plain text, and nothing shows a listener or an error the value.
import { inspect } from "node:util";
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { column, incoming, type QueryEvent, sql } from "../../packages/arbor/src/index.ts";
import { Contact, PlainContact, RotatedContact } from "../support/encrypted-contacts.ts";
import { openHarness, type Harness } from "../support/harness.ts";

describe("an encrypted attribute, outside a record's save", () => {
  let harness: Harness;
  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeEach(() => harness.reset("contacts"));
  const people = () => harness.connect().model(Contact);
  const rotated = () => harness.connect().model(RotatedContact);

  const ssn = "123-45-6789";
  const jane = "jane@example.com";
  const sam = "sam@example.com";
  /** Every row's encrypted cells, as the table holds them. */
  const storedCells = async () =>
    (await harness.connect().model(PlainContact).pluck("ssn", "email")).flat();
  /** That the table holds ciphertext alone. */
  const expectEncrypted = async () => {
    for (const cell of await storedCells()) expect(cell).toMatch(/^arbor1[rd]\./);
  };

  describe("is encrypted by", () => {
    test("insert and insertAll", async () => {
      await people().insert({ ssn, email: jane });
      await people().insertAll([
        { ssn, email: sam },
        { ssn, email: "kim@example.com" },
      ]);

      await expectEncrypted();
      expect(await people().where({ email: sam }).pluck("ssn")).toEqual([ssn]);
    });

    test("upsertAll", async () => {
      const { id } = await people().create({ name: "Jane", email: jane, ssn });

      await people().upsertAll([{ id, name: "Jane Lee", email: jane, ssn: "987-65-4321" }]);

      await expectEncrypted();
      expect(await people().pluck("name", "email", "ssn")).toEqual([
        ["Jane Lee", jane, "987-65-4321"],
      ]);
    });

    test("an upsert's onDuplicate, a value or the incoming one", async () => {
      const { id } = await people().create({ email: jane, ssn });
      const row = { id, email: jane, ssn: "987-65-4321" };

      await people().upsert(row, { onDuplicate: { ssn: "111-11-1111" } });
      expect(await people().pluck("ssn")).toEqual(["111-11-1111"]);
      await people().upsert(row, { onDuplicate: { ssn: sql`${incoming("ssn")}` } });

      await expectEncrypted();
      expect(await people().pluck("ssn")).toEqual(["987-65-4321"]);
    });

    test("updateAll, with attributes or a fragment", async () => {
      await people().create({ email: jane, ssn });

      await people().updateAll({ ssn: "987-65-4321" });
      expect(await people().pluck("ssn")).toEqual(["987-65-4321"]);
      await people().updateAll(sql`${column("ssn")} = ${column("ssn").value("111-11-1111")}`);

      await expectEncrypted();
      expect(await people().pluck("ssn")).toEqual(["111-11-1111"]);
    });

    test("updateColumns", async () => {
      const contact = await people().create({ email: jane, ssn });

      await contact.updateColumns({ ssn: "987-65-4321" });

      await expectEncrypted();
      expect((await people().find(contact.id)).ssn).toBe("987-65-4321");
    });
  });

  test("is matched by an upsert's uniqueBy when it's deterministic", async () => {
    await people().create({ name: "Jane", email: jane });

    await people().upsert({ name: "Jane Lee", email: jane }, { uniqueBy: "email" });

    expect(await people().pluck("name", "email")).toEqual([["Jane Lee", jane]]);
  });

  test("is matched in a fragment when it's deterministic", async () => {
    await people().create({ name: "Jane", email: jane });

    const matching = sql`${column("email")} = ${column("email").value(jane)}`;

    expect(await people().where(matching).pluck("name")).toEqual(["Jane"]);
  });

  test("converts to ciphertext and back with typeForAttribute", () => {
    const email = Contact.typeForAttribute("email");

    const stored = email.serialize(jane);

    expect(stored).toMatch(/^arbor1d\./);
    expect(email.deserialize(stored)).toBe(jane);
    expect(email.serialize(null)).toBeNull();
  });

  describe("under two keys", () => {
    beforeEach(async () => {
      await people().create({ name: "Jane", email: jane });
      await rotated().create({ name: "Jane", email: jane });
      await rotated().create({ name: "Sam", email: sam });
    });

    test("is counted as one group", async () => {
      expect(await rotated().group("email").count()).toEqual(
        new Map([
          [jane, 2],
          [sam, 1],
        ]),
      );
      const byBoth = await rotated().group("email", "name").count();
      expect(new Map([...byBoth].map(([names, count]) => [names.join(), count]))).toEqual(
        new Map([
          [`${jane},Jane`, 2],
          [`${sam},Sam`, 1],
        ]),
      );
    });

    test("is refused a calculation its two groups can't be joined for", async () => {
      const message = (method: string) =>
        `${method}() can't join the groups of "email" that are encrypted under different keys; encrypt the records again under the newest key first`;

      await expect(rotated().group("email").maximum("id")).rejects.toThrow(message("maximum"));
      await expect(rotated().distinct().group("email").count("name")).rejects.toThrow(
        message("count"),
      );
      expect(await rotated().where({ email: sam }).group("email").count("name")).toEqual(
        new Map([[sam, 1]]),
      );
    });
  });

  describe("is never shown", () => {
    test("to a query listener", async () => {
      const events: QueryEvent[] = [];
      const db = harness.connect({ onQuery: (event) => events.push(event) });

      const contact = await db.model(Contact).create({ email: jane, ssn });
      await contact.update({ ssn: "987-65-4321" });
      await db.model(Contact).insertAll([{ email: sam, ssn }]);
      await db
        .model(Contact)
        .where({ email: [jane, sam] })
        .toArray();
      await db.model(Contact).where({ email: jane }).updateAll({ ssn });

      const shown = JSON.stringify(events);
      expect(events.length).toBeGreaterThanOrEqual(5);
      for (const secret of [ssn, "987-65-4321", jane, sam, "arbor1"]) {
        expect(shown).not.toContain(secret);
      }
    });

    test("by an error, or a record's inspection", async () => {
      const contact = await people().create({ email: jane, ssn });
      const error = await people()
        .create({ email: jane, ssn })
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(Error);
      expect(String((error as Error).message)).not.toContain(jane);
      expect(inspect(contact)).not.toContain(ssn);
    });
  });
});
