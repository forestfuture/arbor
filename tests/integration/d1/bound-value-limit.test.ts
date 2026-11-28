import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { column, Model, sql, TooManyBoundValues } from "../../../packages/arbor/src/index.ts";
import { connect, type QueryEvent } from "../../../packages/arbor/src/adapters/d1/index.ts";
import { createTestDatabase, type TestDatabase } from "../../support/d1.ts";

// D1 binds at most 100 values a statement (#540). A table holds at most 100 columns, so a row's
// own values fit, and an upsert's `onDuplicate` values are what take a statement past the limit.

/** The 97 columns a wide row has besides its id and name: `c1` to `c97`. */
const extraNames = Array.from({ length: 97 }, (_, index) => `c${index + 1}`);

class WideRow extends Model.define({
  id: { type: "integer", null: false },
  name: "string",
  ...(Object.fromEntries(extraNames.map((name) => [name, "string"])) as Record<string, "string">),
}) {
  static table = "wide_rows";
}

class Attachment extends Model.define({ id: { type: "integer", null: false }, name: "string" }) {
  static table = "attachments";
}

const schema = new URL("../../fixtures/sqlite/conformance.sql", import.meta.url);

/** A wide row whose JSON alone passes D1's cap on one value, so its 99 values are bound apart. */
const largeRow = () => ({
  id: 1,
  name: "x".repeat(2_000_000),
  ...Object.fromEntries(extraNames.map((name) => [name, name])),
});

/** `onDuplicate` binding one value, which takes the large row's statement to exactly 100. */
const upTo100 = { onDuplicate: { name: sql`${column("name")} || ${"a"}` } };

/** `onDuplicate` binding two values, which take the large row's statement to 101. */
const pastThe100 = { onDuplicate: { name: sql`${column("name")} || ${"a"} || ${"b"}` } };

// Megabytes through Miniflare take seconds under coverage, or beside other suites.
describe("D1's 100 bound values a statement", { timeout: 20_000 }, () => {
  let binding: TestDatabase;
  let dispose: () => Promise<void>;
  let events: QueryEvent[];

  beforeAll(async () => {
    ({ db: binding, dispose } = await createTestDatabase(schema));
    const columns = extraNames.map((name) => `${name} TEXT`).join(", ");
    await binding
      .prepare(`CREATE TABLE wide_rows (id INTEGER PRIMARY KEY, name TEXT, ${columns})`)
      .run();
  });
  afterAll(() => dispose());
  beforeEach(async () => {
    await binding.prepare("DELETE FROM wide_rows").run();
    await binding.prepare("DELETE FROM attachments").run();
    events = [];
  });

  const db = () => connect(binding, { onQuery: (event) => events.push(event) });

  test("an upsert whose onDuplicate takes it past them throws before anything is sent", async () => {
    const upsert = db().model(WideRow).upsert(largeRow(), pastThe100);

    await expect(upsert).rejects.toThrow(TooManyBoundValues);
    await expect(upsert).rejects.toThrow(
      "D1 binds at most 100 values a statement; this one binds 101",
    );
    expect(events).toEqual([]);
    expect(await db().model(WideRow).count()).toBe(0);
  });

  test("in db.batch, no entry is written when one statement passes them", async () => {
    const failing = db().batch((b) => [
      b.insert(Attachment, { id: 1, name: "small" }),
      b.upsert(WideRow, largeRow(), pastThe100),
    ]);

    await expect(failing).rejects.toThrow(TooManyBoundValues);
    expect(events).toEqual([]);
    expect(await db().model(Attachment).count()).toBe(0);
    expect(await db().model(WideRow).count()).toBe(0);
  });

  test("a statement of exactly 100 values is sent (guard)", async () => {
    await db().model(WideRow).upsert(largeRow(), upTo100);

    expect(events.map(({ params }) => params.length)).toEqual([100]);
    const row = await db().model(WideRow).find(1);
    expect(row.name?.length).toBe(2_000_000);
  });
});
