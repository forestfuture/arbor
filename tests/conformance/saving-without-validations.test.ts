import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import {
  abort,
  belongsTo,
  Model,
  ReadonlyRecord,
  RecordNotSaved,
  RecordNotUnique,
  StaleRecord,
} from "../../packages/arbor/src/index.ts";
import type { QueryEvent } from "../../packages/arbor/src/executor.ts";
import { openHarness, type Harness } from "../support/harness.ts";
import { statementKinds } from "../support/statement-kinds.ts";
import { untyped } from "../support/untyped.ts";

/** The callbacks the records ran, in order. */
const ran: string[] = [];

/** A volume whose slug rule is newer than its rows, so an older one may fail it. */
class Volume extends Model.define({
  id: { type: "integer", null: false },
  title: "string",
  slug: "string",
  shelvedAt: "datetime",
  updatedAt: "datetime",
}) {
  static table = "volumes";

  static {
    this.validates("slug", { format: /^[a-z-]+$/ });
    this.beforeValidation(() => void ran.push("beforeValidation"));
    this.afterValidation(() => void ran.push("afterValidation"));
    this.beforeSave((volume) => {
      ran.push("beforeSave");
      if (volume.title === "Atlas") throw abort("the atlas stays as it is");
    });
    this.aroundSave(async (_, next) => {
      ran.push("aroundSave, before");
      await next();
      ran.push("aroundSave, after");
    });
    this.normalizes("title", { with: (title) => title.trim() });
    this.beforeCreate(() => void ran.push("beforeCreate"));
    this.afterCreate(() => void ran.push("afterCreate"));
    this.beforeUpdate(() => void ran.push("beforeUpdate"));
    this.afterUpdate(() => void ran.push("afterUpdate"));
    this.afterSave(() => void ran.push("afterSave"));
    this.afterCommit(() => void ran.push("afterCommit"));
  }
}

class Shelf extends Model.define({
  id: { type: "integer", null: false },
  name: "string",
}) {
  static table = "shelves";
}

/** A volume with a strict rule, a uniqueness rule and a required shelf. */
class CatalogedVolume extends Model.define({
  id: { type: "integer", null: false },
  shelfId: "integer",
  title: "string",
  code: "string",
}) {
  static table = "volumes";
  shelf = belongsTo(Shelf);

  static {
    this.validates("title", { presence: true, strict: true });
    this.validates("code", { uniqueness: true });
  }
}

class Notebook extends Model.define({
  id: { type: "integer", null: false },
  title: "string",
  pagesCount: "integer",
  updatedAt: "datetime",
}) {
  static table = "notebooks";
}

/** A locked page, counted on and touching its notebook, whose body its rule refuses when blank. */
class Page extends Model.define({
  id: { type: "integer", null: false },
  notebookId: "integer",
  body: "string",
  lockVersion: { type: "integer", null: false, default: () => 0 },
}) {
  static table = "pages";
  notebook = belongsTo(Notebook, { counterCache: "pagesCount", touch: true });

  static {
    this.validates("body", { presence: true });
  }
}

const SHELVED_AT = new Date("2026-12-25T09:00:00.000Z");

describe("save({ validate: false })", () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeEach(async () => {
    await harness.reset("volumes");
    await harness.exec("INSERT INTO volumes (id, title, slug) VALUES (?, ?, ?)", [
      1,
      "Soups",
      "Old Slug",
    ]);
    ran.length = 0;
  });

  test("writes a record a rule refuses, with a new updatedAt", async () => {
    const volume = await harness.connect().model(Volume).find(1);
    volume.shelvedAt = SHELVED_AT;

    expect(await volume.save({ validate: false })).toBe(true);

    const stored = await harness.connect().model(Volume).find(1);
    expect(stored.shelvedAt).toEqual(SHELVED_AT);
    expect(stored.updatedAt).toBeInstanceOf(Date);
  });

  test("runs every callback but the validation ones", async () => {
    const volume = await harness.connect().model(Volume).find(1);
    volume.shelvedAt = SHELVED_AT;

    await volume.save({ validate: false });

    expect(ran).toEqual([
      "beforeSave",
      "aroundSave, before",
      "beforeUpdate",
      "afterUpdate",
      "aroundSave, after",
      "afterSave",
      "afterCommit",
    ]);
  });

  test("clears the errors an earlier validation left", async () => {
    const volume = await harness.connect().model(Volume).find(1);
    await volume.isValid();
    expect(volume.errors.get("slug")).toEqual(["is invalid"]);

    await volume.save({ validate: false });

    expect(volume.errors.isEmpty()).toBe(true);
  });

  test("clears the abortReason an earlier save left", async () => {
    const volume = await harness.connect().model(Volume).find(1);
    volume.title = "Atlas";
    await volume.save({ validate: false });
    expect(volume.abortReason).toBe("the atlas stays as it is");
    volume.title = "Breads";

    await volume.save({ validate: false });

    expect(volume.abortReason).toBeUndefined();
  });

  test("is false when a callback aborts, writing nothing", async () => {
    const volume = await harness.connect().model(Volume).find(1);
    volume.title = "Atlas";

    expect(await volume.save({ validate: false })).toBe(false);

    expect(volume.abortReason).toBe("the atlas stays as it is");
    expect((await harness.connect().model(Volume).find(1)).title).toBe("Soups");
  });

  test("writes every unsaved change", async () => {
    const volume = await harness.connect().model(Volume).find(1);
    volume.assign({ title: "Stews", slug: "Older Slug", shelvedAt: SHELVED_AT });

    await volume.save({ validate: false });

    expect(await harness.connect().model(Volume).find(1)).toMatchObject({
      title: "Stews",
      slug: "Older Slug",
      shelvedAt: SHELVED_AT,
    });
  });

  test("runs the create callbacks of a new record", async () => {
    const volume = harness.connect().model(Volume).build({ title: "Breads", slug: "Bad Slug" });

    await volume.save({ validate: false });

    expect(ran).toEqual([
      "beforeSave",
      "aroundSave, before",
      "beforeCreate",
      "afterCreate",
      "aroundSave, after",
      "afterSave",
      "afterCommit",
    ]);
  });

  test("writes a normalized value", async () => {
    const volume = await harness.connect().model(Volume).find(1);
    volume.title = "  Stews ";

    await volume.save({ validate: false });

    expect((await harness.connect().model(Volume).find(1)).title).toBe("Stews");
  });

  test("inserts a new record a rule refuses", async () => {
    const volumes = harness.connect().model(Volume);
    const volume = volumes.build({ title: "Breads", slug: "Bad Slug" });

    expect(await volume.save({ validate: false })).toBe(true);

    expect((await volumes.find(volume.id)).slug).toBe("Bad Slug");
  });
});

describe("saveOrThrow({ validate: false })", () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeEach(() => harness.reset("volumes"));

  test("saves a record a rule refuses", async () => {
    const volumes = harness.connect().model(Volume);
    const volume = volumes.build({ title: "Breads", slug: "Bad Slug" });

    await volume.saveOrThrow({ validate: false });

    expect(await volumes.count()).toBe(1);
  });

  test("throws RecordNotSaved when a callback aborts", async () => {
    const volume = harness.connect().model(Volume).build({ title: "Atlas", slug: "atlas" });

    await expect(volume.saveOrThrow({ validate: false })).rejects.toThrow(RecordNotSaved);
  });
});

describe("save({ validate: false }) on a record its checks would refuse", () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeEach(async () => {
    await harness.reset("volumes", "shelves");
    await harness.exec("INSERT INTO shelves (id, name) VALUES (?, ?)", [1, "Cooking"]);
  });

  test("a strict rule doesn't throw", async () => {
    const volume = harness.connect().model(CatalogedVolume).build({ shelfId: 1, code: "A1" });

    expect(await volume.save({ validate: false })).toBe(true);
  });

  test("a required belongsTo may point at nothing", async () => {
    const volume = harness.connect().model(CatalogedVolume).build({ title: "Soups", code: "A1" });

    expect(await volume.save({ validate: false })).toBe(true);
  });

  test("an enum's unknown value throws TypeError when it's written", async () => {
    class Listing extends Model.define({
      id: { type: "integer", null: false },
      title: { type: "string", enum: ["draft", "published"], validate: true },
    }) {
      static table = "volumes";
    }
    const listing = harness
      .connect()
      .model(Listing)
      .build({ title: untyped("lost") });

    await expect(listing.save({ validate: false })).rejects.toThrow(TypeError);
  });

  test("a uniqueness rule sends no query", async () => {
    const events: QueryEvent[] = [];
    const database = harness.connect({ onQuery: (event) => events.push(event) });
    const volume = database
      .model(CatalogedVolume)
      .build({ shelfId: 1, title: "Soups", code: "A1" });

    await volume.save({ validate: false });

    expect(statementKinds(events)).not.toContain("SELECT");
  });

  test("a taken value throws the database's RecordNotUnique", async () => {
    const volumes = harness.connect().model(CatalogedVolume);
    await volumes.createOrThrow({ shelfId: 1, title: "Soups", code: "A1" });
    const volume = volumes.build({ shelfId: 1, title: "Stews", code: "A1" });

    await expect(volume.save({ validate: false })).rejects.toThrow(RecordNotUnique);
    expect(volume.isNewRecord()).toBe(true);
  });
});

describe("validate: false with a context", () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeEach(async () => {
    await harness.reset("volumes");
    ran.length = 0;
  });

  const both = untyped({ validate: false, context: "create" });
  const refusal = new TypeError(
    "save takes a context or validate: false, not both: a context only chooses which validations run",
  );

  test("save and saveOrThrow throw TypeError before anything runs", async () => {
    const volume = harness.connect().model(Volume).build({ title: "Soups", slug: "soups" });

    await expect(volume.save(both)).rejects.toThrow(refusal);
    await expect(volume.saveOrThrow(both)).rejects.toThrow(refusal);

    expect(ran).toEqual([]);
  });

  test("b.save throws TypeError as the batch is prepared", async () => {
    const database = harness.connect();
    const volume = database.model(Volume).build({ title: "Soups", slug: "soups" });

    await database.batch((b) => {
      expect(() => b.save(volume, both)).toThrow(refusal);
      return [];
    });

    expect(ran).toEqual([]);
  });
});

describe("what save({ validate: false }) still does", () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeEach(async () => {
    await harness.reset("pages", "notebooks");
    await harness.exec("INSERT INTO notebooks (id, title, pages_count) VALUES (?, ?, ?)", [
      1,
      "Recipes",
      0,
    ]);
  });

  test("counts the record on its belongsTo and touches it", async () => {
    const page = harness.connect().model(Page).build({ notebookId: 1 });

    await page.save({ validate: false });

    const notebook = await harness.connect().model(Notebook).find(1);
    expect(notebook.pagesCount).toBe(1);
    expect(notebook.updatedAt).toBeInstanceOf(Date);
  });

  test("checks the record's lockVersion", async () => {
    const pages = harness.connect().model(Page);
    const page = await pages.createOrThrow({ notebookId: 1, body: "Soup" });
    const copy = await pages.find(page.id);
    await page.update({ body: "Stew" });
    copy.body = "";

    await expect(copy.save({ validate: false })).rejects.toThrow(StaleRecord);
  });

  test("refuses a read-only record", async () => {
    const pages = harness.connect().model(Page);
    await pages.createOrThrow({ notebookId: 1, body: "Soup" });
    const page = await pages.where({ body: "Soup" }).readonly().firstOrThrow();
    page.body = "";

    await expect(page.save({ validate: false })).rejects.toThrow(ReadonlyRecord);
  });
});
