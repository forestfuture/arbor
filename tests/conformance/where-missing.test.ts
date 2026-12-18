import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import {
  hasMany,
  IncompatibleRelation,
  UnknownAssociation,
  Model,
  type Relation,
} from "../../packages/arbor/src/index.ts";
import { Comment } from "../fixtures/models/comment.ts";
import { Post } from "../fixtures/models/post.ts";
import { User } from "../fixtures/models/user.ts";
import type { QueryEvent } from "../../packages/arbor/src/executor.ts";
import { openHarness, type Harness } from "../support/harness.ts";

// whereMissing and whereAssociated (#439): records by whether an association links them to one.

class Writer extends Model.define({
  id: { type: "integer", null: false },
  email: { type: "string", null: false },
}) {
  static table = "users";

  publishedArticles = hasMany(Article, {
    foreignKey: "userId",
    scope: (q: Relation<Article>) => q.where({ published: true }),
  });
  livePosts = hasMany(LivePost, { foreignKey: "userId" });
}

class Article extends Model.define({
  id: { type: "integer", null: false },
  userId: { type: "integer", null: false },
  published: { type: "boolean", null: false },
}) {
  static table = "posts";
}

// A post that's only ever seen once published.
class LivePost extends Model.define({
  id: { type: "integer", null: false },
  userId: { type: "integer", null: false },
  published: { type: "boolean", null: false },
}) {
  static table = "posts";

  static {
    this.defaultScope((q) => q.where({ published: true }));
  }

  comments = hasMany(Comment, { foreignKey: "postId" });
}

const idsOf = (records: readonly { id: number }[]) => records.map((record) => record.id);

describe("whereMissing and whereAssociated", () => {
  let harness: Harness;
  const queries: QueryEvent[] = [];
  const db = () => harness.connect({ onQuery: (event) => queries.push(event) });

  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeEach(async () => {
    queries.length = 0;
    await harness.reset("comments", "posts", "profiles", "users");
    await harness.exec(
      "INSERT INTO users (id, email, role) VALUES (1, 'a@example.com', 'admin'), (2, 'b@example.com', 'guest'), (3, 'c@example.com', 'admin')",
    );
    await harness.exec(
      "INSERT INTO posts (id, user_id, title) VALUES (10, 1, 'A1'), (11, 1, 'A2'), (12, 2, 'B1')",
    );
    await harness.exec(
      "INSERT INTO comments (id, post_id, body) VALUES (100, 10, 'on A1'), (101, 12, 'on B1'), (102, NULL, 'loose')",
    );
  });

  describe("whereMissing", () => {
    test("a belongsTo finds the records with no linked record, in one query", async () => {
      const comments = await db().model(Comment).whereMissing("post").toArray();

      expect(comments.map((comment) => comment.body)).toEqual(["loose"]);
      expect(queries).toHaveLength(1);
    });

    // Guards: the check is on the join's link, whichever side holds the foreign key.
    test("a hasMany finds the records with none, each once", async () => {
      await harness.exec("INSERT INTO comments (id, post_id, body) VALUES (103, 10, 'again')");

      const posts = await db().model(Post).whereMissing("comments").toArray();

      expect(idsOf(posts)).toEqual([11]);
    });

    test("a hasOne finds the records with none", async () => {
      await harness.exec("INSERT INTO profiles (id, user_id, bio) VALUES (1, 3, 'Sea')");

      const users = await db().model(User).whereMissing("profile").order({ id: "asc" }).toArray();

      expect(idsOf(users)).toEqual([1, 2]);
    });

    // Guards: the join keeps its scopes in its ON, so the check reads the rows they let join.
    test("an association's scope counts only the records it finds", async () => {
      await harness.exec("UPDATE posts SET published = ? WHERE id = ?", [true, 12]);

      const writers = db().model(Writer).whereMissing("publishedArticles").order({ id: "asc" });

      expect(idsOf(await writers.toArray())).toEqual([1, 3]);
    });

    test("the joined Model's default scope counts only the records it finds", async () => {
      await harness.exec("UPDATE posts SET published = ? WHERE id = ?", [true, 10]);

      const writers = db().model(Writer).whereMissing("livePosts").order({ id: "asc" });

      expect(idsOf(await writers.toArray())).toEqual([2, 3]);
    });

    // A guard: each name adds its own join and check.
    test("several names find the records none of them links", async () => {
      await harness.exec(
        "INSERT INTO users (id, email, role) VALUES (4, 'd@example.com', 'guest')",
      );
      await harness.exec("INSERT INTO profiles (id, user_id, bio) VALUES (1, 3, 'Sea')");

      const users = await db().model(User).whereMissing("posts", "profile").toArray();

      expect(idsOf(users)).toEqual([4]);
    });
  });

  describe("whereAssociated", () => {
    test("a belongsTo finds the records with a linked record", async () => {
      const comments = db().model(Comment).whereAssociated("post").order({ id: "asc" });

      expect(idsOf(await comments.toArray())).toEqual([100, 101]);
    });

    test("a hasMany finds a record once for each linked record", async () => {
      await harness.exec("INSERT INTO comments (id, post_id, body) VALUES (103, 10, 'again')");

      const posts = db().model(Post).whereAssociated("comments").order({ id: "asc" });

      expect(idsOf(await posts.toArray())).toEqual([10, 10, 12]);
    });

    test("distinct() finds each record once", async () => {
      await harness.exec("INSERT INTO comments (id, post_id, body) VALUES (103, 10, 'again')");

      const posts = db().model(Post).whereAssociated("comments").distinct().order({ id: "asc" });

      expect(idsOf(await posts.toArray())).toEqual([10, 12]);
    });

    test("several names find the records every one of them links", async () => {
      await harness.exec("INSERT INTO profiles (id, user_id, bio) VALUES (1, 2, 'Bee')");

      const users = await db().model(User).whereAssociated("posts", "profile").toArray();

      expect(idsOf(users)).toEqual([2]);
    });
  });

  // Guards: the check is a join and a condition, so it combines as they do.
  describe("with other methods", () => {
    test("joins() of the same association makes the join inner, so whereMissing finds none", async () => {
      expect(await db().model(Comment).whereMissing("post").joins("post").toArray()).toEqual([]);
      expect(await db().model(Comment).joins("post").whereMissing("post").toArray()).toEqual([]);
    });

    test("merge() filters by the associated Model", async () => {
      const database = db();
      const posts = database
        .model(Post)
        .whereAssociated("user")
        .merge(database.model(User).where({ role: "admin" }))
        .order({ id: "asc" });

      expect(idsOf(await posts.toArray())).toEqual([10, 11]);
    });

    test("through a hasMany, finds only the owner's records", async () => {
      const user = await db().model(User).find(1);

      expect(idsOf(await user.posts().whereMissing("comments").toArray())).toEqual([11]);
    });

    test("after a scope, finds only the records it matches", async () => {
      const posts = db().model(Post).titled("A1").whereMissing("comments");

      expect(await posts.toArray()).toEqual([]);
    });

    test("unscope() can't drop the join the check uses", () => {
      expect(() => db().model(Comment).whereMissing("post").unscope("leftJoins")).toThrow(
        IncompatibleRelation,
      );
    });

    test("keeps the query's own Model's default scope", async () => {
      await harness.exec(
        "INSERT INTO posts (id, user_id, title, published) VALUES (13, 3, 'C1', ?)",
        [false],
      );
      await harness.exec("UPDATE posts SET published = ? WHERE id = ?", [true, 11]);

      const posts = await db().model(LivePost).whereMissing("comments").toArray();

      expect(idsOf(posts)).toEqual([11]);
    });

    test("unscope() can't drop the inner join whereAssociated uses", () => {
      expect(() => db().model(Comment).whereAssociated("post").unscope("joins")).toThrow(
        IncompatibleRelation,
      );
    });

    test('unscope("where") drops the check and keeps the join', async () => {
      const comments = db().model(Comment).whereMissing("post").unscope("where");

      expect(idsOf(await comments.order({ id: "asc" }).toArray())).toEqual([100, 101, 102]);
    });
  });

  // Guards: names are checked as joins() checks them.
  test("an unknown association throws UnknownAssociation when the query is written", () => {
    // @ts-expect-error: not an association of User
    expect(() => db().model(User).whereMissing("followers")).toThrow(UnknownAssociation);
    // @ts-expect-error: not an association of User
    expect(() => db().model(User).whereAssociated("followers")).toThrow(UnknownAssociation);
  });

  test("a nested spec throws UnknownAssociation, since they take names", () => {
    // @ts-expect-error: whereMissing takes names, not nested joins
    expect(() => db().model(User).whereMissing({ posts: "comments" })).toThrow(UnknownAssociation);
  });
});
