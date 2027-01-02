// Links of several attributes (#1011) whose pairs differ: of two types, listed in another order, to the same table, or read-only.
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import {
  belongsTo,
  hasMany,
  hasOne,
  InvalidModel,
  Model,
  ReadonlyAttribute,
  withDatabase,
} from "../../packages/arbor/src/index.ts";
import { openHarness, type Harness } from "../support/harness.ts";

const destroying: string[] = [];
const destroyed: string[] = [];

class Folder extends Model.define({
  shopId: { type: "integer", null: false },
  id: { type: "integer", null: false },
  parentId: "integer",
  childrenCount: { type: "integer", null: false, default: () => 0 },
  notesCount: { type: "integer", null: false, default: () => 0 },
}) {
  static table = "folders";
  static primaryKey = ["shopId", "id"] as const;

  parent = belongsTo(Folder, {
    foreignKey: ["shopId", "parentId"],
    optional: true,
    counterCache: "childrenCount",
  });
  children = hasMany(Folder, { foreignKey: ["shopId", "parentId"] });
  notes = hasMany(Note, { foreignKey: ["folderId", "shopRef"], primaryKey: ["id", "shopId"] });
  cover = hasOne(Note, { foreignKey: ["shopRef", "folderId"] });

  static {
    this.beforeDestroy((folder) => {
      destroying.push(`${folder.shopId}:${folder.id}`);
    });
    this.afterDestroy((folder) => destroyed.push(`${folder.shopId}:${folder.id}`));
  }
}

// Its shop is text where the folder's is an integer.
class Note extends Model.define({
  id: { type: "integer", null: false },
  shopRef: { type: "string", null: false },
  folderId: "integer",
}) {
  static table = "notes";

  folder = belongsTo(Folder, {
    foreignKey: ["shopRef", "folderId"],
    optional: true,
    counterCache: true,
    autosave: true,
  });
}

class FixedNote extends Model.define({
  id: { type: "integer", null: false },
  shopRef: { type: "string", null: false },
  folderId: { type: "integer", readonly: true },
}) {
  static table = "notes";

  folder = belongsTo(Folder, { foreignKey: ["shopRef", "folderId"] });
}

// Its shop may be null, where its folder may only be set once.
class LooseNote extends Model.define({
  id: { type: "integer", null: false },
  shopRef: "string",
  folderId: { type: "integer", readonly: true },
}) {
  static table = "notes";
}

class LooseFolder extends Folder {
  looseCover = hasOne(LooseNote, { foreignKey: ["shopRef", "folderId"] });
}

// Its links are all its key, so it can't leave its folder.
class Shelf extends Model.define({
  shopId: { type: "integer", null: false },
  folderId: { type: "integer", null: false },
}) {
  static table = "shelves";
  static primaryKey = ["shopId", "folderId"] as const;

  folder = belongsTo(Folder, {
    foreignKey: ["shopId", "folderId"],
    autosave: true,
    optional: true,
  });
}

describe("a link of several attributes", () => {
  let harness: Harness;
  let connection: ReturnType<Harness["connect"]>;
  // One connection for a test's records, which are only saved together on the same one.
  const db = () => connection;
  const folder = (shopId: number, id: number) => db().model(Folder).find([shopId, id]);
  const ids = (records: readonly { id: number }[]) =>
    records.map(({ id }) => id).sort((a, b) => a - b);
  const counts = async (column: string) =>
    (await harness.exec(`SELECT shop_id, id, ${column} FROM folders ORDER BY shop_id, id`)).map(
      (row) => `${Number(row["shop_id"])}:${Number(row["id"])} ${Number(row[column])}`,
    );
  const noteRows = async () =>
    (await harness.exec("SELECT id, shop_ref, folder_id FROM notes ORDER BY id")).map((row) => {
      const at = row["folder_id"] === null ? "none" : Number(row["folder_id"]);
      return `${Number(row["id"])} ${String(row["shop_ref"])}:${at}`;
    });

  beforeAll(async () => {
    harness = await openHarness({ schema: "empty" });
    connection = harness.connect();
    for (const sql of [
      "CREATE TABLE folders (shop_id INTEGER NOT NULL, id INTEGER NOT NULL, parent_id INTEGER, children_count INTEGER NOT NULL, notes_count INTEGER NOT NULL, PRIMARY KEY (shop_id, id))",
      "CREATE TABLE notes (id INTEGER NOT NULL PRIMARY KEY, shop_ref VARCHAR(20) NOT NULL, folder_id INTEGER)",
      "CREATE TABLE shelves (shop_id INTEGER NOT NULL, folder_id INTEGER NOT NULL, PRIMARY KEY (shop_id, folder_id))",
    ]) {
      await harness.exec(sql);
    }
    return () => harness.dispose();
  });

  beforeEach(async () => {
    await harness.exec("DELETE FROM notes");
    await harness.exec("DELETE FROM folders");
    await db()
      .model(Folder)
      .insertAll([
        { shopId: 1, id: 1, parentId: null, childrenCount: 1, notesCount: 2 },
        { shopId: 1, id: 2, parentId: 1, childrenCount: 0, notesCount: 0 },
        { shopId: 2, id: 1, parentId: null, childrenCount: 1, notesCount: 1 },
        { shopId: 2, id: 2, parentId: 1, childrenCount: 0, notesCount: 0 },
      ]);
    await db()
      .model(Note)
      .insertAll([
        { id: 1, shopRef: "1", folderId: 1 },
        { id: 2, shopRef: "1", folderId: 1 },
        { id: 3, shopRef: "2", folderId: 1 },
        { id: 4, shopRef: "01", folderId: 1 },
      ]);
    destroying.length = 0;
    destroyed.length = 0;
  });

  describe("with one pair of text and an integer", () => {
    test("is read both ways", async () => {
      const note = await db().model(Note).find(3);

      expect((await note.folder())?.shopId).toBe(2);
      expect(ids(await (await folder(1, 1)).notes().toArray())).toEqual([1, 2]);
    });

    test("is preloaded, text in another form linking to nothing", async () => {
      const notes = await db().model(Note).includes("folder").order({ id: "asc" }).toArray();

      expect(notes.map((note) => note.loaded("folder")?.shopId)).toEqual([1, 1, 2, undefined]);
    });

    test("is joined", async () => {
      const notes = await db()
        .model(Note)
        .joins("folder")
        .where({ folder: { shopId: 2 } })
        .toArray();

      expect(ids(notes)).toEqual([3]);
    });

    test("writes each in its own type", async () => {
      await (await folder(2, 2)).notes().create({ id: 9 });

      expect(await noteRows()).toContain("9 2:2");
      expect(await counts("notes_count")).toEqual(["1:1 2", "1:2 0", "2:1 1", "2:2 1"]);
    });

    test("counts a record out of the one folder it links to", async () => {
      await (await db().model(Note).find(3)).destroyOrThrow();

      expect(await counts("notes_count")).toEqual(["1:1 2", "1:2 0", "2:1 0", "2:2 0"]);
    });

    test("counts out a record loaded without its foreign key", async () => {
      const note = await db().model(Note).select("id").find(3);

      await note.destroyOrThrow();

      expect(await counts("notes_count")).toEqual(["1:1 2", "1:2 0", "2:1 0", "2:2 0"]);
    });
  });

  describe("listed in another order on each side", () => {
    test("counts out the records a hasMany removes", async () => {
      await (await folder(1, 1)).notes().deleteAll();

      expect(await noteRows()).toEqual(["1 1:none", "2 1:none", "3 2:1", "4 01:1"]);
      expect(await counts("notes_count")).toEqual(["1:1 0", "1:2 0", "2:1 1", "2:2 0"]);
    });

    test("points its records back at their owner", async () => {
      const owner = await db().model(Folder).includes("notes").find([2, 1]);

      expect(owner.loaded("notes")[0]?.loaded("folder")).toBe(owner);
    });

    test("resets a counter to its rows", async () => {
      await harness.exec("UPDATE folders SET notes_count = 9");

      await withDatabase(db(), () => Folder.resetCounters([1, 1], "notes"));

      expect(await counts("notes_count")).toEqual(["1:1 2", "1:2 9", "2:1 9", "2:2 9"]);
    });
  });

  describe("to its own table", () => {
    test("reads a parent and its children", async () => {
      const child = await folder(2, 2);

      expect((await child.parent())?.shopId).toBe(2);
      expect((await (await folder(1, 1)).children().toArray()).map(({ shopId }) => shopId)).toEqual(
        [1],
      );
    });

    test("counts a child out of its parent alone", async () => {
      await (await folder(2, 2)).destroyOrThrow();

      expect(await counts("children_count")).toEqual(["1:1 1", "1:2 0", "2:1 0"]);
    });

    test("clears a child's parent, not its shop", async () => {
      const child = await folder(2, 2);

      child.parent.set(null);
      await child.saveOrThrow();

      expect([child.shopId, child.parentId]).toEqual([2, null]);
      expect(await counts("children_count")).toEqual(["1:1 1", "1:2 0", "2:1 0", "2:2 0"]);
    });

    test("counts out the children a parent's deleteAll removes", async () => {
      await (await folder(1, 1)).children().deleteAll();

      expect(await counts("children_count")).toEqual(["1:1 0", "1:2 0", "2:1 1", "2:2 0"]);
    });
  });

  test("is left whole by a set that one of them refuses", async () => {
    const note = await db().model(FixedNote).find(3);

    expect(() => note.folder.set(db().model(Folder).build({ shopId: 1, id: 7 }))).toThrow(
      ReadonlyAttribute,
    );

    expect([note.shopRef, note.folderId]).toEqual(["2", 1]);
  });

  test("is set when its read-only attribute keeps its value", async () => {
    const note = await db().model(FixedNote).find(3);

    note.folder.set(await folder(1, 1));
    await note.saveOrThrow();

    expect(await noteRows()).toContain("3 1:1");
  });

  test("is cleared before the record it points at, marked for destruction, is destroyed", async () => {
    const note = await db().model(Note).find(3);
    (await note.folder())!.markForDestruction();

    await note.saveOrThrow();

    expect(destroyed).toEqual(["2:1"]);
    expect(await noteRows()).toContain("3 2:none");
  });

  test("is left whole when a hasOne's record can't clear one of them", async () => {
    const owner = await db().model(LooseFolder).find([2, 1]);
    const cover = await owner.looseCover();

    await expect(owner.looseCover.set(null)).rejects.toThrow(ReadonlyAttribute);

    expect([cover?.shopRef, cover?.folderId]).toEqual(["2", 1]);
  });

  test("that can't be cleared keeps the record it points at from being destroyed", async () => {
    const shelf = db().model(Shelf).build({ shopId: 2, folderId: 2 });
    (await shelf.folder())!.markForDestruction();

    await expect(shelf.save()).rejects.toThrow(InvalidModel);

    expect(destroying).toEqual([]);
  });

  test("is cleared in the hasOne's record another replaces, but for its shop", async () => {
    const owner = await folder(2, 1);

    await owner.cover.create({ id: 9 });

    expect(await noteRows()).toEqual(["1 1:1", "2 1:1", "3 2:none", "4 01:1", "9 2:1"]);
  });
});
