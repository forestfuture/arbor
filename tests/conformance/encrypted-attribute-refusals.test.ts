/* oxlint-disable typescript/no-unsafe-declaration-merging -- each interface stands in for the
   declarations arbor schema generates, which merge from another file: the accessors they
   type are defined when the Model's attributes resolve. */
// Queries an encrypted attribute can't answer (#651), refused rather than left to match nothing: ciphertext has no order and no text to match, and, encrypted differently each time, no equal values. The compiler refuses most too, so arguments are cast past it here.
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import {
  belongsTo,
  column,
  contains,
  eq,
  gt,
  Model,
  sql,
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
  models: { Contact: "contacts", Remark: "remarks" },
} as const;

abstract class ApplicationRecord extends Model {
  static override schema = schema;
  static override encryptionKey() {
    return "an-encryption-key-of-at-least-32-bytes";
  }
}

class Contact extends ApplicationRecord {
  static override attributes = {
    ssn: { encrypted: true },
    email: { encrypted: { deterministic: true } },
  } as const;
}
interface Contact extends TableAttributes<typeof contacts, (typeof Contact)["attributes"]> {}

class Remark extends ApplicationRecord {
  author = belongsTo(Contact, { foreignKey: "userId" });
}
interface Remark extends TableAttributes<typeof remarks> {}

describe("a query an encrypted attribute can't answer", () => {
  let harness: Harness;
  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeEach(() => harness.reset("remarks", "contacts"));
  const db = () => harness.connect();
  const people = () => db().model(Contact);

  const ssn = "123-45-6789";
  const jane = "jane@example.com";
  const unmatchable = (method: string) =>
    new TypeError(
      `${method}() can't match "ssn", which is encrypted differently each time; declare it encrypted: { deterministic: true } to query it, or match null`,
    );

  describe("encrypted differently each time", () => {
    test("is refused a value, alone or in a list", () => {
      expect(() => people().where({ ssn } as never)).toThrow(unmatchable("where"));
      expect(() => people().where({ ssn: [null, ssn] } as never)).toThrow(unmatchable("where"));
      expect(() => people().whereNot({ ssn } as never)).toThrow(unmatchable("whereNot"));
    });

    test("is refused a value through a join", () => {
      const joined = () => db().model(Remark).joins("author");

      expect(() => joined().where({ author: { ssn } } as never)).toThrow(unmatchable("where"));
    });

    test("matches null", async () => {
      await people().create({ name: "Jane", ssn });
      await people().create({ name: "Sam" });

      expect(await people().where({ ssn: null }).pluck("name")).toEqual(["Sam"]);
      expect(await people().whereNot({ ssn: null }).pluck("name")).toEqual(["Jane"]);
    });

    test("is refused a value in a condition's fragment", () => {
      const fragment = sql`${column("ssn")} = ${column("ssn").value(ssn)}`;

      expect(() => people().where(fragment)).toThrow(unmatchable("where"));
    });

    test("can't be grouped by", () => {
      expect(() => people().group("ssn" as never)).toThrow(
        new TypeError(
          `group() can't group by "ssn", which is encrypted differently each time; declare it encrypted: { deterministic: true }`,
        ),
      );
    });

    test("has no distinct values, unless the primary key is among them", async () => {
      await people().create({ name: "Jane", ssn });
      await people().create({ name: "Sam", ssn });
      const message =
        `distinct() can't compare "ssn", which is encrypted ` +
        "differently each time; declare it encrypted: { deterministic: true }";

      await expect(people().distinct().pluck("ssn")).rejects.toThrow(message);
      await expect(people().distinct().pluck("name", "ssn")).rejects.toThrow(message);
      await expect(people().distinct().count("ssn")).rejects.toThrow(message);
      await expect(people().distinct().group("name").count("ssn")).rejects.toThrow(message);
      await expect(people().select("ssn").distinct().toArray()).rejects.toThrow(message);
      await expect(
        db().model(Remark).joins("author").distinct().pluck("author.ssn"),
      ).rejects.toThrow(message);
      expect(await people().distinct().count()).toBe(2);
      expect(await people().count("ssn")).toBe(2);
      expect(await people().select("id", "ssn").distinct().toArray()).toHaveLength(2);
    });

    test("can't be an upsert's uniqueBy", async () => {
      await expect(people().upsert({ ssn }, { uniqueBy: "ssn" as never })).rejects.toThrow(
        unmatchable("upsert"),
      );
    });
  });

  describe("encrypted either way", () => {
    test.each(["ssn", "email"])("%s can't be compared or matched as text", (name) => {
      expect(() => people().where({ [name]: gt("a") } as never)).toThrow(
        new TypeError(`where() can't compare "${name}", an encrypted attribute`),
      );
      for (const match of [contains("1"), eq(jane, { caseSensitive: false })]) {
        expect(() => people().where({ [name]: match } as never)).toThrow(
          new TypeError(`where() can't match text in "${name}", an encrypted attribute`),
        );
      }
    });

    test.each(["ssn", "email"])("%s can't be ordered by", (name) => {
      const message = (method: string) =>
        new TypeError(`${method}() can't order by "${name}", an encrypted attribute`);

      expect(() => people().order({ [name]: "asc" } as never)).toThrow(message("order"));
      expect(() => people().reorder({ [name]: "asc" } as never)).toThrow(message("reorder"));
      expect(() => people().inOrderOf(name as never, [jane] as never)).toThrow(
        message("inOrderOf"),
      );
    });

    test.each(["ssn", "email"])("%s has no minimum or maximum", async (name) => {
      await expect(people().minimum(name as never)).rejects.toThrow(
        new TypeError(`minimum() can't compare "${name}", an encrypted attribute`),
      );
      await expect(
        people()
          .group("name")
          .maximum(name as never),
      ).rejects.toThrow(new TypeError(`maximum() can't compare "${name}", an encrypted attribute`));
    });
  });

  test("encrypted deterministically, is grouped by and made distinct", async () => {
    await people().create({ name: "Jane", email: jane });
    await people().create({ name: "Sam", email: "sam@example.com" });

    expect(new Set(await people().distinct().pluck("email"))).toEqual(
      new Set([jane, "sam@example.com"]),
    );
    expect(await people().where({ email: jane }).group("email").count()).toEqual(
      new Map([[jane, 1]]),
    );
    expect(await people().distinct().count("email")).toBe(2);
  });
});
