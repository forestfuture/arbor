import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import {
  belongsTo,
  contains,
  gt,
  IncompatibleRelation,
  Model,
  sql,
  UnknownAssociation,
  UnknownAttribute,
} from "../../packages/arbor/src/index.ts";
import { Post } from "../fixtures/models/post.ts";
import { User } from "../fixtures/models/user.ts";
import type { QueryEvent } from "../../packages/arbor/src/executor.ts";
import { openHarness, type Harness } from "../support/harness.ts";

// Conditions keyed by a joined association (#438): `where({ user: { role: "admin" } })`, and
// `rewhere` and `unscope` of them (#837).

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

// A user whose role is also its position, and a post that names it as its staffer: a condition on
// one name is a condition on the other.
class Staffer extends Model.define({
  id: { type: "integer", null: false },
  email: { type: "string", null: false },
  role: "string",
  position: { aliasOf: "role" },
}) {
  static table = "users";
}

class Memo extends Model.define({
  id: { type: "integer", null: false },
  userId: { type: "integer", null: false },
  title: { type: "string", null: false },
}) {
  static table = "posts";

  staffer = belongsTo(Staffer, { foreignKey: "userId" });
  adminStaffer = belongsTo(Staffer, {
    foreignKey: "userId",
    scope: (q) => q.where({ role: "admin" }),
  });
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
    // @ts-expect-error a list isn't conditions
    expect(() => joined.where({ user: [{ role: "admin" }] })).toThrow(TypeError);
    // @ts-expect-error a fragment goes to merge()
    expect(() => joined.where({ user: sql`role = 'admin'` })).toThrow(/merge\(\)/);
    // Refused as an own attribute's undefined is.
    expect(() => joined.where({ user: undefined })).toThrow(/gives "user" undefined/);
  });

  test("rewhere, given an association the query doesn't join", () => {
    expect(() => posts().rewhere({ user: { role: "admin" } })).toThrow(IncompatibleRelation);
  });

  test("unscope, given an association the query doesn't join, at any depth", () => {
    expect(() => posts().unscope({ where: { user: "role" } })).toThrow(IncompatibleRelation);
    expect(() =>
      posts()
        .joins("user")
        .unscope({ where: { user: { profile: "bio" } } }),
    ).toThrow(/"user\.profile"/);
  });

  test("rewhere, given an attribute the joined Model doesn't have", () => {
    const joined = posts().joins("user");

    // @ts-expect-error a User has no title
    expect(() => joined.rewhere({ user: { title: "A1" } })).toThrow(UnknownAttribute);
  });

  test("unscope, given an attribute the joined Model doesn't have", () => {
    const joined = posts().joins("user");

    // @ts-expect-error a User has no title
    expect(() => joined.unscope({ where: { user: "title" } })).toThrow(UnknownAttribute);
  });

  test("unscope, given an association the Model doesn't have", () => {
    const joined = posts().joins("user");

    // @ts-expect-error a Post has no association named usr
    expect(() => joined.unscope({ where: { usr: "role" } })).toThrow(UnknownAssociation);
  });

  test("unscope, given an association's name as an attribute's", () => {
    const joined = posts().joins("user");

    // @ts-expect-error a name alone is an attribute's, and user is an association
    expect(() => joined.unscope({ where: "user" })).toThrow(UnknownAttribute);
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

describe("rewhere and unscope of a joined association's conditions", () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeEach(async () => {
    await harness.reset("comments", "posts", "profiles", "users");
    await harness.exec(
      "INSERT INTO users (id, email, role) VALUES (1, 'a@example.com', 'admin'), (2, 'b@example.com', 'guest'), (3, 'c@example.com', 'admin')",
    );
    await harness.exec(
      "INSERT INTO posts (id, user_id, title) VALUES (10, 1, 'A1'), (11, 1, 'A2'), (12, 2, 'B1')",
    );
    await harness.exec(
      "INSERT INTO profiles (id, user_id, bio) VALUES (1, 1, 'writes'), (2, 2, 'reads')",
    );
  });

  let db: ReturnType<Harness["connect"]>;
  beforeEach(() => {
    db = harness.connect();
  });

  const posts = () => db.model(Post);
  const joined = () => posts().joins("user");
  const ids = async (relation: ReturnType<typeof posts>) =>
    idsOf(await relation.order({ id: "asc" }).toArray());

  test("rewhere replaces the conditions on a joined attribute", async () => {
    const guests = joined()
      .where({ user: { role: "admin" } })
      .rewhere({ user: { role: "guest" } });

    expect(await ids(guests)).toEqual([12]);
  });

  test("rewhere replaces a merged Relation's conditions on the joined attribute", async () => {
    const guests = joined()
      .merge(db.model(User).where({ role: "admin" }))
      .rewhere({ user: { role: "guest" } });

    expect(await ids(guests)).toEqual([12]);
  });

  test("rewhere keeps the conditions on the join's other attributes", async () => {
    const firstUsers = joined()
      .where({ user: { role: "guest", id: 1 } })
      .rewhere({ user: { role: ["admin", "guest"] } });

    expect(await ids(firstUsers)).toEqual([10, 11]);
  });

  test("rewhere replaces the Model's own and a joined attribute's in one object", async () => {
    const rewritten = joined()
      .where({ title: "A1", user: { role: "admin" } })
      .rewhere({ title: "B1", user: { role: "guest" } });

    expect(await ids(rewritten)).toEqual([12]);
  });

  test("unscope drops the conditions on a joined attribute", async () => {
    const unscoped = joined()
      .where({ user: { role: "admin" } })
      .unscope({ where: { user: "role" } });

    expect(await ids(unscoped)).toEqual([10, 11, 12]);
  });

  test("unscope drops the conditions on a list of a join's attributes", async () => {
    const unscoped = joined()
      .where({ user: { role: "admin", email: "a@example.com" } })
      .unscope({ where: { user: ["role", "email"] } });

    expect(await ids(unscoped)).toEqual([10, 11, 12]);
  });

  test("unscope drops a nested association's conditions, keyed under its parent's", async () => {
    const unscoped = posts()
      .joins({ user: "profile" })
      .where({ user: { profile: { bio: "writes" } } })
      .unscope({ where: { user: { profile: "bio" } } });

    expect(await ids(unscoped)).toEqual([10, 11, 12]);
  });

  test("unscope takes the Model's own names and joined ones in one list", async () => {
    const unscoped = joined()
      .where({ title: "A1", user: { role: "admin" } })
      .unscope({ where: ["title", { user: "role" }] });

    expect(await ids(unscoped)).toEqual([10, 11, 12]);
  });

  test("a whereNot on a join goes only when every attribute it names is dropped", async () => {
    const dropped = joined()
      .whereNot({ user: { role: "guest" } })
      .unscope({ where: { user: "role" } });
    const kept = joined()
      .whereNot({ user: { role: "guest", email: "b@example.com" } })
      .unscope({ where: { user: "role" } });

    expect(await ids(dropped)).toEqual([10, 11, 12]);
    expect(await ids(kept)).toEqual([10, 11]);
  });

  test("a merged fragment on the join stays", async () => {
    const unscoped = joined()
      .merge(db.model(User).where(sql`role = 'admin'`))
      .unscope({ where: { user: "role" } });

    expect(await ids(unscoped)).toEqual([10, 11]);
  });

  test("an unscope of a joined attribute carries over through merge", async () => {
    const merged = joined()
      .where({ user: { role: "admin" } })
      .merge(joined().unscope({ where: { user: "role" } }));

    expect(await ids(merged)).toEqual([10, 11, 12]);
  });

  test("rewhere of a joined attribute replaces the conditions on its alias", async () => {
    const memos = db
      .model(Memo)
      .joins("staffer")
      .where({ staffer: { position: "admin" } })
      .rewhere({ staffer: { role: "guest" } });

    expect(idsOf(await memos.toArray())).toEqual([12]);
  });

  test("unscope of a joined alias drops the conditions on its attribute", async () => {
    const memos = db
      .model(Memo)
      .joins("staffer")
      .where({ staffer: { role: "admin" } })
      .unscope({ where: { staffer: "position" } });

    expect(idsOf(await memos.order({ id: "asc" }).toArray())).toEqual([10, 11, 12]);
  });

  test("an or naming the Model's own attribute and a joined one stays when only the joined is dropped", async () => {
    const either = joined()
      .where({ title: "A1" })
      .or(joined().where({ user: { role: "guest" } }));

    expect(await ids(either.unscope({ where: { user: "role" } }))).toEqual([10, 12]);
  });

  test("a joined association's scope stays in its join", async () => {
    const memos = db
      .model(Memo)
      .joins("adminStaffer")
      .unscope({ where: { adminStaffer: "role" } });

    expect(idsOf(await memos.order({ id: "asc" }).toArray())).toEqual([10, 11]);
  });

  test("dropping a Model's conditions on one join keeps those on its other", async () => {
    const posts = joined()
      .joins({ user: "posts" })
      .where({ title: "A1", user: { posts: { title: "A2" } } })
      .unscope({ where: { user: { posts: "title" } } });

    expect(await ids(posts.distinct())).toEqual([10]);
  });

  test("a whereMissing check is a condition on the join's link attribute", async () => {
    await harness.exec(
      "INSERT INTO comments (id, post_id, body) VALUES (100, 10, 'on A1'), (101, 12, 'on B1')",
    );
    const commentless = posts().whereMissing("comments");

    expect(await ids(commentless)).toEqual([11]);
    expect(await ids(commentless.unscope({ where: { comments: "postId" } }).distinct())).toEqual([
      10, 11, 12,
    ]);
  });
});
