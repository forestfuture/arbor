// A Model with a composite primary key (#650) in associations: a join table's above all, whose key is its two foreign keys.
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { belongsTo, hasMany, hasOne, InvalidModel, Model } from "../../packages/arbor/src/index.ts";
import { openHarness, type Harness } from "../support/harness.ts";

const destroyed: string[] = [];

class Article extends Model.define({
  id: { type: "integer", null: false },
  title: { type: "string", null: false },
  taggingsCount: { type: "integer", null: false, default: () => 0 },
}) {
  static table = "articles";

  taggings = hasMany(Tagging, { dependent: "destroy" });
  tags = hasMany(Tag, { through: "taggings" });
  rows = hasMany(Tagging, { dependent: "deleteAll" });
  lead = hasOne(Tagging, { dependent: "delete" });
  labelings = hasMany(Labeling, { as: "subject" });
}

class Tag extends Model.define({
  id: { type: "integer", null: false },
  name: { type: "string", null: false },
}) {
  static table = "tags";

  taggings = hasMany(Tagging);
  articles = hasMany(Article, { through: "taggings" });
  labelings = hasMany(Labeling);
}

// Its key is the two rows it joins, so a pair is joined once.
class Tagging extends Model.define({
  articleId: { type: "integer", null: false },
  tagId: { type: "integer", null: false },
}) {
  static table = "taggings";
  static primaryKey = ["articleId", "tagId"] as const;

  article = belongsTo(Article, { counterCache: true });
  tag = belongsTo(Tag);

  static {
    this.afterDestroy((tagging) => destroyed.push(pair(tagging)));
  }
}

// A key that holds a polymorphic link's type as well.
class Labeling extends Model.define({
  tagId: { type: "integer", null: false },
  subjectType: { type: "string", null: false },
  subjectId: { type: "integer", null: false },
}) {
  static table = "labelings";
  static primaryKey = ["tagId", "subjectType", "subjectId"] as const;

  tag = belongsTo(Tag);
  subject = belongsTo([Article, Tag]);
}

const pair = ({ articleId, tagId }: Tagging) => `${articleId}:${tagId}`;

describe("an association of a Model with a composite primary key", () => {
  let harness: Harness;
  let connection: ReturnType<Harness["connect"]>;
  // One connection for a test's records, which are only saved together on the same one.
  const db = () => connection;
  const taggingRows = async () =>
    (await harness.exec("SELECT article_id, tag_id FROM taggings ORDER BY article_id, tag_id")).map(
      (row) => `${Number(row["article_id"])}:${Number(row["tag_id"])}`,
    );
  const counts = async () =>
    (await harness.exec("SELECT taggings_count FROM articles ORDER BY id")).map((row) =>
      Number(row["taggings_count"]),
    );

  beforeAll(async () => {
    harness = await openHarness({ schema: "empty" });
    connection = harness.connect();
    for (const sql of [
      "CREATE TABLE articles (id INTEGER NOT NULL PRIMARY KEY, title VARCHAR(40) NOT NULL, taggings_count INTEGER NOT NULL)",
      "CREATE TABLE tags (id INTEGER NOT NULL PRIMARY KEY, name VARCHAR(40) NOT NULL)",
      "CREATE TABLE taggings (article_id INTEGER NOT NULL, tag_id INTEGER NOT NULL, PRIMARY KEY (article_id, tag_id))",
      "CREATE TABLE labelings (tag_id INTEGER NOT NULL, subject_type VARCHAR(40) NOT NULL, subject_id INTEGER NOT NULL, PRIMARY KEY (tag_id, subject_type, subject_id))",
    ]) {
      await harness.exec(sql);
    }
    return () => harness.dispose();
  });

  beforeEach(async () => {
    for (const table of ["articles", "tags", "taggings", "labelings"]) {
      await harness.exec(`DELETE FROM ${table}`);
    }
    await db()
      .model(Article)
      .insertAll([
        { id: 1, title: "Oak", taggingsCount: 2 },
        { id: 2, title: "Elm", taggingsCount: 2 },
      ]);
    await db()
      .model(Tag)
      .insertAll([
        { id: 1, name: "trees" },
        { id: 2, name: "news" },
        { id: 3, name: "paper" },
      ]);
    await db()
      .model(Tagging)
      .insertAll([
        { articleId: 1, tagId: 1 },
        { articleId: 1, tagId: 2 },
        { articleId: 2, tagId: 1 },
        { articleId: 2, tagId: 3 },
      ]);
    destroyed.length = 0;
  });

  describe("through it", () => {
    const names = (tags: readonly Tag[]) => tags.map(({ name }) => name).sort();

    test("records are read", async () => {
      const article = await db().model(Article).find(1);

      expect(names(await article.tags().toArray())).toEqual(["news", "trees"]);
    });

    test("records are preloaded", async () => {
      const articles = await db().model(Article).includes("tags").order({ id: "asc" }).toArray();

      expect(articles.map((article) => names(article.loaded("tags")))).toEqual([
        ["news", "trees"],
        ["paper", "trees"],
      ]);
    });

    test("records are joined", async () => {
      const tagged = await db()
        .model(Article)
        .joins("tags")
        .merge(db().model(Tag).where({ name: "paper" }))
        .toArray();

      expect(tagged.map(({ id }) => id)).toEqual([2]);
    });

    test("a pushed record gets a join row, and is counted", async () => {
      const article = await db().model(Article).find(1);
      const paper = await db().model(Tag).find(3);

      await article.tags().push(paper);

      expect(await taggingRows()).toEqual(["1:1", "1:2", "1:3", "2:1", "2:3"]);
      expect(await counts()).toEqual([3, 2]);
    });

    test("a created record gets a join row", async () => {
      const article = await db().model(Article).find(1);

      await article.tags().create({ id: 9, name: "bark" });

      expect(await taggingRows()).toContain("1:9");
    });

    test("a deleted record loses only its own join row", async () => {
      const article = await db().model(Article).find(1);
      const trees = await db().model(Tag).find(1);

      await article.tags().delete(trees);

      expect(await taggingRows()).toEqual(["1:2", "2:1", "2:3"]);
    });
  });

  describe("a hasMany of its records", () => {
    test("is preloaded in the key's order", async () => {
      const tags = await db().model(Tag).includes("taggings").order({ id: "asc" }).toArray();

      expect(tags.map((tag) => tag.loaded("taggings").map(pair))).toEqual([
        ["1:1", "2:1"],
        ["1:2"],
        ["2:3"],
      ]);
    });

    test("removes only the records given, from the table and from what's loaded", async () => {
      const article = await db().model(Article).includes("rows").find(2);
      const gone = article.loaded("rows").find(({ tagId }) => tagId === 3)!;

      await article.rows().delete(await db().model(Tagging).find([2, 3]));

      expect(await taggingRows()).toEqual(["1:1", "1:2", "2:1"]);
      expect(article.loaded("rows")).not.toContain(gone);
      expect(article.loaded("rows").map(pair)).toEqual(["2:1"]);
    });

    test("destroys its records with their owner", async () => {
      const article = await db().model(Article).find(2);

      await article.destroy();

      expect(destroyed.sort()).toEqual(["2:1", "2:3"]);
      expect(await taggingRows()).toEqual(["1:1", "1:2"]);
    });

    test("holds a created record once", async () => {
      const article = await db().model(Article).includes("taggings").find(1);

      await article.taggings().create({ tagId: 3 });

      expect(article.loaded("taggings").map(pair)).toEqual(["1:1", "1:2", "1:3"]);
    });
  });

  describe("a counter cache its belongsTo keeps", () => {
    test("counts a record out as it's destroyed", async () => {
      const tagging = await db().model(Tagging).find([1, 2]);

      await tagging.destroy();

      expect(await counts()).toEqual([1, 2]);
    });

    test("moves with a record whose key changes", async () => {
      const tagging = await db().model(Tagging).find([1, 2]);

      await tagging.update({ articleId: 2 });

      expect(await counts()).toEqual([1, 3]);
      expect(await taggingRows()).toEqual(["1:1", "2:1", "2:2", "2:3"]);
    });
  });

  test("a hasOne replaces its record, deleting only that one's row", async () => {
    const article = await db().model(Article).find(1);
    const replacement = db().model(Tagging).build({ tagId: 3 });

    await article.lead.set(replacement);
    await article.saveOrThrow();

    expect(await taggingRows()).toEqual(["1:2", "1:3", "2:1", "2:3"]);
  });

  test("a hasOne given another copy of its own record keeps it", async () => {
    const article = await db().model(Article).find(1);

    await article.lead.set(await db().model(Tagging).find([1, 1]));
    await article.saveOrThrow();

    expect(await taggingRows()).toEqual(["1:1", "1:2", "2:1", "2:3"]);
  });

  test("a polymorphic belongsTo is preloaded for a page of its records", async () => {
    await db()
      .model(Labeling)
      .insertAll([
        { tagId: 1, subjectType: "Article", subjectId: 2 },
        { tagId: 1, subjectType: "Tag", subjectId: 2 },
        { tagId: 2, subjectType: "Article", subjectId: 1 },
      ]);

    const page = await db()
      .model(Labeling)
      .includes("subject")
      .order({ tagId: "asc", subjectType: "asc" })
      .limit(2)
      .toArray();

    expect(
      page.map((labeling) => {
        const subject = labeling.loaded("subject");
        return subject instanceof Article ? subject.title : subject?.name;
      }),
    ).toEqual(["Elm", "news"]);
  });
});

// An id names several shops' orders, so linking by it alone could reach another shop's (#650).
describe("an association linked by a composite primary key", () => {
  class Order extends Model.define({
    shopId: { type: "integer", null: false },
    id: { type: "integer", null: false },
  }) {
    static table = "orders";
    static primaryKey = ["shopId", "id"] as const;
  }

  test("is refused from a belongsTo that doesn't say which attribute it links by", () => {
    class Item extends Model.define({ id: "integer", orderId: "integer" }) {
      order = belongsTo(Order);
    }

    expect(() => Item.all()).toThrow(
      new InvalidModel(
        'Item association "order" links by Order\'s primary key, which is several attributes (shopId, id); pair each with one of its own, as in foreignKey: ["shopId", "orderId"], or name the one it links by, as in primaryKey: "id", which must be unique by itself',
      ),
    );
  });

  test("is refused from a hasMany that doesn't say which attribute it links by", () => {
    class Item extends Model.define({ id: "integer", orderId: "integer" }) {}
    class ListedOrder extends Order {
      items = hasMany(Item, { foreignKey: "orderId" });
    }

    expect(() => ListedOrder.all()).toThrow(
      new InvalidModel(
        'ListedOrder association "items" links by ListedOrder\'s primary key, which is several attributes (shopId, id); pair each with one of its own, as in foreignKey: ["shopId", "orderId"], or name the one it links by, as in primaryKey: "id", which must be unique by itself',
      ),
    );
  });

  test("is made by the one attribute it names", () => {
    class Item extends Model.define({ id: "integer", orderId: "integer" }) {
      order = belongsTo(Order, { primaryKey: "id" });
    }

    expect(() => Item.all()).not.toThrow();
  });
});
