import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { connect, type QueryEvent } from "../../../packages/arbor/src/adapters/d1/index.ts";
import { hasMany, Model } from "../../../packages/arbor/src/index.ts";
import { createTestDatabase, type TestDatabase } from "../../support/d1.ts";

class Note extends Model.define({
  id: { type: "integer", null: false },
  shelfId: { type: "integer", null: false },
}) {}

class Shelf extends Model.define({ id: { type: "integer", null: false } }) {
  static table = "shelves";

  notes = hasMany(Note);
  newestNotes = hasMany(Note, { scope: (q) => q.order({ id: "desc" }) });
}

describe("a preload reads each row once (#982)", () => {
  let binding: TestDatabase;
  let dispose: () => Promise<void>;
  const events: QueryEvent[] = [];
  const shelves = () => connect(binding, { onQuery: (event) => events.push(event) }).model(Shelf);
  /** The rows D1 read for the notes. */
  const rowsRead = () => events.find(({ model }) => model === "Note")?.meta?.rows_read;
  const idsOn = async (shelf: Shelf | null, name: "notes" | "newestNotes") =>
    (await shelf![name]().toArray()).map((note) => note.id);

  beforeAll(async () => {
    ({ db: binding, dispose } = await createTestDatabase());
    await binding.batch([
      binding.prepare("CREATE TABLE shelves (id INTEGER PRIMARY KEY)"),
      binding.prepare("CREATE TABLE notes (id INTEGER PRIMARY KEY, shelf_id INTEGER NOT NULL)"),
      binding.prepare("CREATE INDEX notes_shelf_id ON notes (shelf_id)"),
      binding.prepare("INSERT INTO shelves (id) VALUES (1), (2)"),
      // 40 notes, on each shelf in turn.
      binding.prepare(
        "WITH RECURSIVE ids (id) AS (SELECT 1 UNION ALL SELECT id + 1 FROM ids WHERE id < 40) INSERT INTO notes (id, shelf_id) SELECT id, id % 2 + 1 FROM ids",
      ),
    ]);
  });
  afterAll(() => dispose());
  beforeEach(() => {
    events.length = 0;
  });

  test("by the foreign key's index, with no sort, and keeps primary key order", async () => {
    const [first] = await shelves().includes("notes").order({ id: "asc" }).toArray();

    expect(await idsOn(first!, "notes")).toEqual(Array.from({ length: 20 }, (_, n) => 2 * n + 2));
    // 40 notes, 2 shelves in the subquery, and 2 more to look each shelf's notes up.
    expect(rowsRead()).toBeLessThan(50);
  });

  test("but sorts by a scope's own order, which reads them again", async () => {
    const [first] = await shelves().includes("newestNotes").order({ id: "asc" }).toArray();

    expect((await idsOn(first!, "newestNotes")).slice(0, 3)).toEqual([40, 38, 36]);
    expect(rowsRead()).toBeGreaterThan(80);
  });
});
