// Destroying an owner whose key was changed and not saved (#1020): its `dependent:` strategies reach the records of the row it deletes, never those of the key it holds in memory.
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import {
  belongsTo,
  defineType,
  DeleteRestriction,
  hasMany,
  hasOne,
  MissingAttribute,
  Model,
} from "../../packages/arbor/src/index.ts";
import { openHarness, type Harness } from "../support/harness.ts";

class Tag extends Model.define({
  id: { type: "integer", null: false },
}) {
  static table = "tags";
}

class Post extends Model.define({
  id: { type: "integer", null: false },
  authorId: "integer",
  authorSlug: "string",
  tagId: "integer",
}) {
  static table = "posts";

  tag = belongsTo(Tag, { optional: true });
}

const authorAttributes = {
  id: { type: "integer", null: false },
  slug: "string",
} as const;

const byAuthor = { foreignKey: "authorId" } as const;
const bySlug = { foreignKey: "authorSlug", primaryKey: "slug" } as const;

class DestroyingAuthor extends Model.define(authorAttributes) {
  static table = "authors";
  posts = hasMany(Post, { ...byAuthor, dependent: "destroy" });
}

class DeletingAuthor extends Model.define(authorAttributes) {
  static table = "authors";
  posts = hasMany(Post, { ...byAuthor, dependent: "deleteAll" });
}

class NullifyingAuthor extends Model.define(authorAttributes) {
  static table = "authors";
  posts = hasMany(Post, { ...byAuthor, dependent: "nullify" });
}

class RestrictingAuthor extends Model.define(authorAttributes) {
  static table = "authors";
  posts = hasMany(Post, { ...byAuthor, dependent: "restrictWithException" });
}

class OnePostAuthor extends Model.define(authorAttributes) {
  static table = "authors";
  post = hasOne(Post, { ...byAuthor, dependent: "destroy" });
}

/** Its posts hold its slug, not its primary key. */
class SluggedAuthor extends Model.define(authorAttributes) {
  static table = "authors";
  posts = hasMany(Post, { ...bySlug, dependent: "destroy" });
}

/** Its posts are the join records to its tags. */
class TaggingAuthor extends Model.define(authorAttributes) {
  static table = "authors";
  posts = hasMany(Post, byAuthor);
  tags = hasMany(Tag, { through: "posts", dependent: "deleteAll" });
}

/** The strategies above, by its slug, which may be null. */
class SlugDeletingAuthor extends Model.define(authorAttributes) {
  static table = "authors";
  posts = hasMany(Post, { ...bySlug, dependent: "deleteAll" });
}

class SlugRestrictingAuthor extends Model.define(authorAttributes) {
  static table = "authors";
  posts = hasMany(Post, { ...bySlug, dependent: "restrictWithException" });
}

class SlugOnePostAuthor extends Model.define(authorAttributes) {
  static table = "authors";
  post = hasOne(Post, { ...bySlug, dependent: "delete" });
}

class SlugTaggingAuthor extends Model.define(authorAttributes) {
  static table = "authors";
  posts = hasMany(Post, bySlug);
  tags = hasMany(Tag, { through: "posts", dependent: "deleteAll" });
}

/** A slug this app no longer takes in capitals, though older rows have them. */
const lowercaseSlug = defineType({
  storedAs: "string",
  cast: (input) => String(input),
  serialize(slug) {
    if (slug !== slug.toLowerCase()) throw new TypeError(`${slug} has capitals`);
    return slug;
  },
  deserialize: (stored) => stored,
});

class LowercaseSlugAuthor extends Model.define({
  id: { type: "integer", null: false },
  slug: lowercaseSlug,
}) {
  static table = "authors";
  posts = hasMany(Post, { ...bySlug, dependent: "deleteAll" });
}

describe("destroying an owner by its saved key", () => {
  let harness: Harness;
  const db = () => harness.connect();
  /** Each post's row as `id:author`, read past the library. */
  const posts = async () =>
    (await harness.exec("SELECT id, author_id FROM posts ORDER BY id")).map(
      (row) =>
        `${Number(row["id"])}:${row["author_id"] === null ? "none" : Number(row["author_id"])}`,
    );
  const authors = async () =>
    (await harness.exec("SELECT id FROM authors ORDER BY id")).map((row) => Number(row["id"]));

  beforeAll(async () => {
    harness = await openHarness({ schema: "empty" });
    await harness.exec("CREATE TABLE authors (id INTEGER NOT NULL PRIMARY KEY, slug VARCHAR(20))");
    await harness.exec("CREATE TABLE tags (id INTEGER NOT NULL PRIMARY KEY)");
    await harness.exec(
      "CREATE TABLE posts (id INTEGER NOT NULL PRIMARY KEY, author_id INTEGER, author_slug VARCHAR(20), tag_id INTEGER)",
    );
    return () => harness.dispose();
  });
  beforeEach(async () => {
    for (const table of ["posts", "tags", "authors"]) await harness.exec(`DELETE FROM ${table}`);
    await harness.exec("INSERT INTO authors (id, slug) VALUES (1, 'jane'), (2, 'sam')");
    await harness.exec("INSERT INTO tags (id) VALUES (1), (2)");
    await harness.exec(
      "INSERT INTO posts (id, author_id, author_slug, tag_id) VALUES (10, 1, 'jane', 1), (20, 2, 'sam', 2)",
    );
  });

  test.each([
    ["dependent: destroy", DestroyingAuthor],
    ["dependent: deleteAll", DeletingAuthor],
    ["a hasOne's dependent: destroy", OnePostAuthor],
    ["a join Model's dependent: deleteAll", TaggingAuthor],
  ] as const)("removes the saved key's records, not the new one's, with %s", async (_, model) => {
    const author = await db().model<typeof Model>(model).find(1);
    author.assign({ id: 2 } as never);

    await author.destroyOrThrow();

    expect(await authors()).toEqual([2]);
    expect(await posts()).toEqual(["20:2"]);
  });

  test("lets the saved key's records go with dependent: nullify", async () => {
    const author = await db().model(NullifyingAuthor).find(1);
    author.id = 2;

    await author.destroyOrThrow();

    expect(await posts()).toEqual(["10:none", "20:2"]);
  });

  test("is still refused by the saved key's records", async () => {
    const author = await db().model(RestrictingAuthor).find(1);
    author.id = 3;

    await expect(author.destroy()).rejects.toThrow(DeleteRestriction);

    expect(await authors()).toEqual([1, 2]);
  });

  test("isn't refused by the new key's records", async () => {
    await harness.exec("DELETE FROM posts WHERE id = 10");
    const author = await db().model(RestrictingAuthor).find(1);
    author.id = 2;

    await author.destroyOrThrow();

    expect(await authors()).toEqual([2]);
    expect(await posts()).toEqual(["20:2"]);
  });

  test("removes the records of a saved key that isn't the primary key", async () => {
    const author = await db().model(SluggedAuthor).find(1);
    author.slug = "sam";

    await author.destroyOrThrow();

    expect(await posts()).toEqual(["20:2"]);
  });

  test("removes the records of a saved key that was cleared", async () => {
    const author = await db().model(SluggedAuthor).find(1);
    author.slug = null;

    await author.destroyOrThrow();

    expect(await posts()).toEqual(["20:2"]);
  });

  test("removes the saved key's records when the new key's were read first", async () => {
    const author = await db().model(DestroyingAuthor).find(1);
    author.id = 2;
    await author.posts().toArray();

    await author.destroyOrThrow();

    expect(await posts()).toEqual(["20:2"]);
  });

  test("leaves records without an owner when its saved key is null", async () => {
    await harness.exec("UPDATE authors SET slug = NULL WHERE id = 1");
    await harness.exec("UPDATE posts SET author_slug = NULL WHERE id = 10");
    const author = await db().model(SluggedAuthor).find(1);
    author.slug = "sam";

    await author.destroyOrThrow();

    expect(await posts()).toEqual(["10:1", "20:2"]);
  });

  test.each([
    ["dependent: destroy", SluggedAuthor],
    ["dependent: deleteAll", SlugDeletingAuthor],
    ["dependent: restrictWithException", SlugRestrictingAuthor],
    ["a hasOne's dependent: delete", SlugOnePostAuthor],
    ["a join Model's dependent: deleteAll", SlugTaggingAuthor],
  ] as const)("throws for a key assigned but never loaded, with %s", async (_, model) => {
    const partial = db()
      .model<typeof Model>(model)
      .select("id" as never);
    const author = (await partial.first())!;
    author.assign({ slug: "sam" } as never);

    await expect(author.destroy()).rejects.toThrow(MissingAttribute);

    expect(await authors()).toEqual([1, 2]);
    expect(await posts()).toEqual(["10:1", "20:2"]);
  });

  test("takes a saved key its custom type would no longer store", async () => {
    await harness.exec("UPDATE authors SET slug = 'Jane' WHERE id = 1");
    await harness.exec("UPDATE posts SET author_slug = 'Jane' WHERE id = 10");
    const author = await db().model(LowercaseSlugAuthor).find(1);

    await author.destroyOrThrow();

    expect(await posts()).toEqual(["20:2"]);
  });

  test("uses a key its beforeDestroy saved", async () => {
    class RenumberedAuthor extends DestroyingAuthor {
      static {
        this.beforeDestroy(async (author) => {
          await author.updateColumns({ id: 3 });
        });
      }
    }
    await harness.exec("UPDATE posts SET author_id = 3 WHERE id = 10");
    const author = await db().model(RenumberedAuthor).find(1);

    await author.destroyOrThrow();

    expect(await authors()).toEqual([2]);
    expect(await posts()).toEqual(["20:2"]);
  });

  test.each([
    ["dependent: destroy", SluggedAuthor],
    ["dependent: deleteAll", SlugDeletingAuthor],
    ["dependent: restrictWithException", SlugRestrictingAuthor],
    ["a hasOne's dependent: delete", SlugOnePostAuthor],
    ["a join Model's dependent: deleteAll", SlugTaggingAuthor],
  ] as const)("with no key, leaves records that have no owner, with %s", async (_, model) => {
    await harness.exec("UPDATE authors SET slug = NULL WHERE id = 1");
    await harness.exec("UPDATE posts SET author_slug = NULL WHERE id = 10");
    const author = await db().model<typeof Model>(model).find(1);

    await author.destroyOrThrow();

    expect(await authors()).toEqual([2]);
    expect(await posts()).toEqual(["10:1", "20:2"]);
  });
});
