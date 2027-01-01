// How many rows D1 reads to match an encrypted attribute whose column may hold plain text (#651).
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { Model } from "../../../packages/arbor/src/index.ts";
import { connect, type QueryEvent } from "../../../packages/arbor/src/adapters/d1/index.ts";
import { createTestDatabase, type TestDatabase } from "../../support/d1.ts";

const MEMBERS = 50;

class MigratingMember extends Model.define({
  id: { type: "integer", null: false },
  email: { type: "string", encrypted: { deterministic: true, allowUnencrypted: true } },
}) {
  static override table = "members";
  static override encryptionKey() {
    return "an-encryption-key-of-at-least-32-bytes";
  }
}

describe("matching an indexed attribute while its rows are being encrypted", () => {
  let binding: TestDatabase;
  let dispose: () => Promise<void>;
  const events: QueryEvent[] = [];
  const members = () =>
    connect(binding, { onQuery: (event) => events.push(event) }).model(MigratingMember);
  const rowsRead = () => events.reduce((sum, event) => sum + (event.meta?.rows_read ?? 0), 0);

  beforeAll(async () => {
    ({ db: binding, dispose } = await createTestDatabase());
    await binding.exec("CREATE TABLE members (id INTEGER PRIMARY KEY, email TEXT UNIQUE)");
    await binding
      .prepare(
        "INSERT INTO members (id, email) SELECT value, value || '@example.com' FROM json_each(?)",
      )
      .bind(JSON.stringify(Array.from({ length: MEMBERS }, (_, index) => index + 1)))
      .run();
  });
  afterAll(() => dispose());
  beforeEach(() => {
    events.length = 0;
  });

  test("reads only the rows that match a value", async () => {
    expect((await members().findBy({ email: "47@example.com" }))?.id).toBe(47);
    expect(rowsRead()).toBeLessThan(MEMBERS / 2);
  });

  test("reads only the rows that match a list with null", async () => {
    expect(
      await members()
        .where({ email: ["47@example.com", null] })
        .pluck("id"),
    ).toEqual([47]);
    expect(rowsRead()).toBeLessThan(MEMBERS / 2);
  });
});
