// What finds or guards one row by a composite primary key (#650): signed ids, tokens for a purpose, optimistic locking, encrypted attributes and filtered errors.
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { Model, RecordNotFound, StaleRecord } from "../../packages/arbor/src/index.ts";
import {
  createCompositeTables,
  keyOf,
  Order,
  orderRows,
  Reading,
  seedOrders,
} from "../support/composite-orders.ts";
import { openHarness, type Harness } from "../support/harness.ts";

const secret = "a-signing-secret-of-at-least-32-bytes";

class SignedOrder extends Order {
  static override signingSecret() {
    return secret;
  }
  static {
    this.generatesTokenFor("receipt", { dependsOn: (order) => order.status });
  }
}

class SignedReading extends Reading {
  static override signingSecret() {
    return secret;
  }
}

/** Its `item_count` counts its saves. */
class LockedOrder extends Model.define({
  shopId: { type: "integer", null: false },
  id: { type: "integer", null: false },
  status: "string",
  lockVersion: { type: "integer", null: false, column: "item_count", default: () => 0 },
}) {
  static override table = "orders";
  static override primaryKey = ["shopId", "id"] as const;
}

/** A shop's notes, each encrypted. */
class Note extends Model.define({
  shopId: { type: "integer", null: false },
  id: { type: "integer", null: false },
  body: { type: "string", encrypted: { allowUnencrypted: true } },
}) {
  static override table = "notes";
  static override primaryKey = ["shopId", "id"] as const;
  static override encryptionKey() {
    return "an-encryption-key-of-at-least-32-bytes";
  }
}

describe("a record with a composite primary key", () => {
  let harness: Harness;
  beforeAll(async () => {
    harness = await openHarness({ schema: "empty" });
    await createCompositeTables(harness);
    await harness.exec(
      "CREATE TABLE notes (shop_id INTEGER NOT NULL, id INTEGER NOT NULL, body VARCHAR(500), PRIMARY KEY (shop_id, id))",
    );
    return () => harness.dispose();
  });
  beforeEach(() => seedOrders(harness));
  const db = () => harness.connect();

  describe("signed", () => {
    test("is found by its whole key", async () => {
      const signedId = await (await db().model(SignedOrder).find([2, 1])).signedId();

      const found = await db().model(SignedOrder).findSigned(signedId);

      expect(found && keyOf(found)).toBe("2:1");
    });

    test("isn't found through another shop's orders", async () => {
      const signedId = await (await db().model(SignedOrder).find([2, 1])).signedId();

      expect(await db().model(SignedOrder).where({ shopId: 1 }).findSigned(signedId)).toBeNull();
    });

    test("is found by a date in its key", async () => {
      await harness.exec("DELETE FROM readings");
      const at = new Date("2027-01-01T08:30:00.125Z");
      const reading = await db().model(SignedReading).create({ device: "attic", at, level: 3 });

      const found = await db()
        .model(SignedReading)
        .findSigned(await reading.signedId());

      expect(found?.level).toBe(3);
    });

    test("isn't found once the key lists its attributes in another order", async () => {
      class Reordered extends Model.define({
        shopId: { type: "integer", null: false },
        id: { type: "integer", null: false },
      }) {
        static override table = "orders";
        static override primaryKey = ["id", "shopId"] as const;
        static override signingSecret() {
          return secret;
        }
      }
      const signedId = await (await db().model(SignedOrder).find([2, 1])).signedId();

      expect(await db().model(Reordered).findSigned(signedId)).toBeNull();
    });

    test("isn't found once the key is one attribute, nor the other way round", async () => {
      class Single extends Model.define({
        shopId: { type: "integer", null: false },
        id: { type: "integer", null: false },
      }) {
        static override table = "orders";
        static override signingSecret() {
          return secret;
        }
      }
      const composite = await (await db().model(SignedOrder).find([2, 1])).signedId();
      const single = await (
        await db().model(Single).findByOrThrow({ shopId: 2, id: 1 })
      ).signedId();

      expect(await db().model(Single).findSigned(composite)).toBeNull();
      expect(await db().model(SignedOrder).findSigned(single)).toBeNull();
    });

    test("for a purpose, is found while what the token depends on is the same", async () => {
      const order = await db().model(SignedOrder).find([2, 1]);
      const token = await order.generateTokenFor("receipt");

      const found = await db().model(SignedOrder).findByTokenFor("receipt", token);
      await order.update({ status: "paid" });

      expect(found && keyOf(found)).toBe("2:1");
      expect(await db().model(SignedOrder).findByTokenFor("receipt", token)).toBeNull();
    });
  });

  test("is locked apart from another with the same id", async () => {
    const first = await db().model(LockedOrder).find([1, 1]);
    const second = await db().model(LockedOrder).find([1, 1]);
    const other = await db().model(LockedOrder).find([2, 1]);

    await first.update({ status: "paid" });
    await other.update({ status: "lost" });

    await expect(second.update({ status: "sent" })).rejects.toThrow(StaleRecord);
    expect(await orderRows(harness)).toEqual(["1:1 paid", "1:2 paid", "2:1 lost", "2:2 open"]);
  });

  test("is encrypted without the other rows with its id", async () => {
    await harness.exec("DELETE FROM notes");
    await harness.exec("INSERT INTO notes VALUES (1, 1, 'plain'), (2, 1, 'plain')");

    expect(await (await db().model(Note).find([2, 1])).encrypt()).toBe(true);

    const [one, two] = await harness.exec("SELECT body FROM notes ORDER BY shop_id");
    expect(one?.["body"]).toBe("plain");
    expect(two?.["body"]).not.toBe("plain");
    expect((await db().model(Note).find([2, 1])).body).toBe("plain");
  });

  test("is missing under its key, a filtered attribute's value left out", async () => {
    class PrivateOrder extends Order {
      static override filterAttributes = ["shop_id"];
    }

    await expect(db().model(PrivateOrder).find([9, 1])).rejects.toThrow(
      new RecordNotFound("PrivateOrder with shopId [FILTERED] and id 1 not found"),
    );
  });
});
