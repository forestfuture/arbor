import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import {
  belongsTo,
  contains,
  gt,
  IncompatibleRelation,
  Model,
  sql,
  UnknownAttribute,
} from "../../packages/arbor/src/index.ts";
import { Post } from "../fixtures/models/post.ts";
import { User } from "../fixtures/models/user.ts";
import type { QueryEvent } from "../../packages/arbor/src/executor.ts";
import { openHarness, type Harness } from "../support/harness.ts";

// Conditions keyed by a joined association (#438): `where({ user: { role: "admin" } })`.

// A user whose email is normalized, and a post that names it as its author: a condition under
// "author" is normalized as the user's.
class Member extends Model.define({
  id: { type: "integer", null: false },
  email: { type: "string", null: false },
}) {
  static table = "users";

  static {
    this.normalizes("email", { with: (email) => email.trim().toLowerCase() });
  }
}

class Entry extends Model.define({
  id: { type: "integer", null: false },
  userId: { type: "integer", null: false },
  title: { type: "string", null: false },
}) {
  static table = "posts";

  author = belongsTo(Member, { foreignKey: "userId" });
}

const idsOf = (records: readonly { id: number }[]) => records.map((record) => record.id);

describe("conditions on a joined association", () => {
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

  test("a belongsTo's attributes filter the records, in one query", async () => {
    const posts = db()
      .model(Post)
      .joins("user")
      .where({ user: { role: "admin" } });

    expect(idsOf(await posts.order({ id: "asc" }).toArray())).toEqual([10, 11]);
    expect(queries).toHaveLength(1);
  });
  test("a hasMany's attributes filter the records it's joined through", async () => {
    const posts = db()
      .model(Post)
      .joins("comments")
      .where({ comments: { body: "on B1" } });

    expect(idsOf(await posts.toArray())).toEqual([12]);
  });

  test("a joined attribute takes a list, a comparison, a text match or null", async () => {
    const posts = db().model(Post);
    const ids = async (relation: typeof posts) =>
      idsOf(await relation.order({ id: "asc" }).toArray());

    expect(await ids(posts.joins("user").where({ user: { role: ["guest"] } }))).toEqual([12]);
    expect(await ids(posts.joins("user").where({ user: { id: gt(1) } }))).toEqual([12]);
    expect(await ids(posts.joins("comments").where({ comments: { body: contains("B") } }))).toEqual(
      [12],
    );
    expect(await ids(posts.leftJoins("comments").where({ comments: { body: null } }))).toEqual([
      11,
    ]);
  });

  test("a joined attribute's condition is normalized as its Model's", async () => {
    const entries = db()
      .model(Entry)
      .joins("author")
      .where({ author: { email: "  A@Example.com " } });

    expect(idsOf(await entries.order({ id: "asc" }).toArray())).toEqual([10, 11]);
  });

  test("the Model's own attributes and a joined one's go in one object", async () => {
    const posts = db()
      .model(Post)
      .joins("user")
      .where({ title: "A2", user: { role: "admin" } });

    expect(idsOf(await posts.toArray())).toEqual([11]);
  });

  test("whereNot negates the whole object, the joined attributes with the Model's own", async () => {
    await harness.exec("UPDATE posts SET published = 1 WHERE id = 11");
    const posts = db()
      .model(Post)
      .joins("user")
      .whereNot({ published: true, user: { role: "admin" } });

    expect(idsOf(await posts.order({ id: "asc" }).toArray())).toEqual([10, 12]);
  });

  test("or takes a side with a joined association's conditions", async () => {
    const posts = db().model(Post).joins("user");
    const either = posts.where({ user: { role: "guest" } }).or(posts.where({ title: "A1" }));

    expect(idsOf(await either.order({ id: "asc" }).toArray())).toEqual([10, 12]);
  });

  test("a nested association's attributes are keyed under its parent's", async () => {
    await harness.exec(
      "INSERT INTO profiles (id, user_id, bio) VALUES (1, 1, 'writes'), (2, 2, 'reads')",
    );
    const posts = db()
      .model(Post)
      .joins({ user: "profile" })
      .where({ user: { role: "admin", profile: { bio: "writes" } } });

    expect(idsOf(await posts.order({ id: "asc" }).toArray())).toEqual([10, 11]);
  });

  test("a Model joined twice is told apart by the key that names its join", async () => {
    const posts = db()
      .model(Post)
      .joins({ user: "posts" })
      .where({ title: "A1", user: { posts: { title: "A2" } } });

    expect(idsOf(await posts.toArray())).toEqual([10]);
  });

  test("findBy and its kin take a joined association's conditions", async () => {
    const posts = db().model(Post).joins("user");

    expect((await posts.findBy({ title: "A2", user: { role: "admin" } }))?.id).toBe(11);
    expect((await posts.findByOrThrow({ user: { role: "guest" } })).id).toBe(12);
    expect((await posts.findSoleBy({ user: { email: "b@example.com" } })).id).toBe(12);
  });

  test("exists takes a joined association's conditions", async () => {
    const posts = db().model(Post).joins("user");

    expect(await posts.exists({ user: { email: "c@example.com" } })).toBe(false);
  });

  test("deleteBy deletes only the rows a joined association's conditions match", async () => {
    await harness.exec("DELETE FROM comments");

    expect(
      await db()
        .model(Post)
        .joins("user")
        .deleteBy({ user: { role: "guest" } }),
    ).toBe(1);
    expect(idsOf(await db().model(Post).order({ id: "asc" }).toArray())).toEqual([10, 11]);
  });

  test("destroyBy destroys only the records a joined association's conditions match", async () => {
    await harness.exec("DELETE FROM comments");
    const posts = db().model(Post).joins("user");

    expect(idsOf(await posts.destroyBy({ title: "A1", user: { role: "admin" } }))).toEqual([10]);
    expect(idsOf(await db().model(Post).order({ id: "asc" }).toArray())).toEqual([11, 12]);
  });

  test("whereNot of a left-joined association's conditions leaves out the rows with no link", async () => {
    const posts = db()
      .model(Post)
      .leftJoins("comments")
      .whereNot({ comments: { body: "on A1" } });

    // NOT (body = 'on A1') is NULL for post 11, which has no comment, so it's left out too.
    expect(idsOf(await posts.order({ id: "asc" }).toArray())).toEqual([12]);
  });
});

describe("conditions on a joined association, refused", () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });

  const posts = () => harness.connect().model(Post);

  test("an association the query doesn't join, at any depth", () => {
    expect(() => posts().where({ user: { role: "admin" } })).toThrow(IncompatibleRelation);
    expect(() => posts().where({ user: { role: "admin" } })).toThrow(/joins\("user"\)/);
    expect(() =>
      posts()
        .joins("user")
        .where({ user: { profile: { bio: "writes" } } }),
    ).toThrow(/"user\.profile"/);
  });

  test("a key that's neither an attribute nor an association", () => {
    // @ts-expect-error a Post has no association named usr
    expect(() => posts().where({ usr: { role: "admin" } })).toThrow(UnknownAttribute);
  });

  test("an attribute the joined Model doesn't have", () => {
    expect(() =>
      posts()
        .joins("user")
        // @ts-expect-error a User has no title
        .where({ user: { title: "A1" } }),
    ).toThrow(UnknownAttribute);
  });

  test("a record, a list or a fragment in place of the association's attributes", () => {
    const user = User.build({ id: 1, email: "a@example.com" });
    const joined = posts().joins("user");

    // @ts-expect-error a record isn't conditions; its key goes to the foreign key
    expect(() => joined.where({ user })).toThrow(/a record/);
    expect(() => joined.where({ user: [{ role: "admin" }] })).toThrow(TypeError);
    expect(() => joined.where({ user: sql`role = 'admin'` })).toThrow(/merge\(\)/);
    // Refused as an own attribute's undefined is.
    expect(() => joined.where({ user: undefined })).toThrow(/gives "user" undefined/);
  });

  test("rewhere and unscope take only the Model's own attributes", () => {
    const joined = posts().joins("user");

    // @ts-expect-error rewhere doesn't take an association's conditions yet (#837)
    expect(() => joined.rewhere({ user: { role: "admin" } })).toThrow(TypeError);
    // @ts-expect-error unscope names the Model's own attributes
    expect(() => joined.unscope({ where: "user" })).toThrow(TypeError);
  });

  test("findOrCreateBy, given a joined association's conditions", async () => {
    const joined = posts().joins("user");

    // @ts-expect-error its conditions become the new record's attributes
    await expect(joined.findOrCreateBy({ user: { role: "admin" } })).rejects.toThrow(
      UnknownAttribute,
    );
  });
});

describe("a Relation with a joined association's conditions", () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeEach(async () => {
    await harness.reset("comments", "posts", "users");
    await harness.exec(
      "INSERT INTO users (id, email, role) VALUES (1, 'a@example.com', 'admin'), (2, 'b@example.com', 'guest')",
    );
    await harness.exec(
      "INSERT INTO posts (id, user_id, title) VALUES (10, 1, 'A1'), (11, 1, 'A2'), (12, 2, 'B1')",
    );
  });

  const admins = () =>
    harness
      .connect()
      .model(Post)
      .joins("user")
      .where({ user: { role: "admin" } });

  test("keeps them through rewhere and unscope of its own attributes", async () => {
    const rewritten = admins().where({ title: "A1" }).rewhere({ title: "B1" });
    const unscoped = admins().where({ title: "A1" }).unscope({ where: "title" });

    expect(idsOf(await rewritten.toArray())).toEqual([]);
    expect(idsOf(await unscoped.order({ id: "asc" }).toArray())).toEqual([10, 11]);
  });

  test("builds records with only its own equality conditions", () => {
    const post = admins().where({ title: "New" }).build();

    expect(post.title).toBe("New");
    expect(post).not.toHaveProperty("role");
  });

  test("creates records with only its own equality conditions", async () => {
    const post = await admins().where({ title: "New", userId: 2 }).create();

    expect(post.isPersisted()).toBe(true);
    expect(post.title).toBe("New");
    expect(post).not.toHaveProperty("role");
  });
});
