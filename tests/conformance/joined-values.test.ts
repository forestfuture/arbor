import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import {
  belongsTo,
  hasMany,
  IncompatibleRelation,
  Model,
  UnknownAssociation,
  UnknownAttribute,
} from "../../packages/arbor/src/index.ts";
import { Comment } from "../fixtures/models/comment.ts";
import { Post } from "../fixtures/models/post.ts";
import { User } from "../fixtures/models/user.ts";
import type { QueryEvent } from "../../packages/arbor/src/executor.ts";
import { openHarness, type Harness } from "../support/harness.ts";

// Reading a joined Model's attributes (#441): `pluck` and `pick` of `"user.email"`.

// A user whose role is also its position, whose standing is an enum stored as an integer, and who
// has a nickname that isn't a column; and a post that names it as its author.
class Author extends Model.define({
  id: { type: "integer", null: false },
  email: { type: "string", null: false },
  role: "string",
  position: { aliasOf: "role" },
  standing: { column: "suspended", type: "integer", enum: { clear: 0, held: 1 } },
  nickname: { type: "string", virtual: true },
}) {
  static table = "users";

  pieces = hasMany(Piece, { foreignKey: "userId" });
  notes = hasMany(Note, { through: "pieces", source: "notes" });
  /** The author's pieces, its query joining each one's author. */
  bylinedPieces = hasMany(Piece, { foreignKey: "userId", scope: (q) => q.joins("author") });
}

class Piece extends Model.define({
  id: { type: "integer", null: false },
  userId: { type: "integer", null: false },
  title: { type: "string", null: false },
}) {
  static table = "posts";

  author = belongsTo(Author, { foreignKey: "userId" });
  notes = hasMany(Note, { foreignKey: "postId" });
}

class Note extends Model.define({
  id: { type: "integer", null: false },
  postId: "integer",
  body: "string",
}) {
  static table = "comments";
}

describe("plucking joined attributes", () => {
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
      "INSERT INTO users (id, email, role, is_active, created_at) VALUES (1, 'jane@example.com', 'admin', ?, '2026-01-02T03:04:05.000Z'), (2, 'sam@example.com', NULL, ?, NULL)",
      [true, false],
    );
    await harness.exec(
      "INSERT INTO posts (id, user_id, title) VALUES (10, 1, 'A1'), (11, 1, 'A2'), (12, 2, 'B1')",
    );
    await harness.exec(
      "INSERT INTO comments (id, post_id, body) VALUES (100, 10, 'on A1'), (101, 12, 'on B1')",
    );
    await harness.exec("INSERT INTO profiles (id, user_id, bio) VALUES (50, 1, 'Writes')");
    queries.length = 0;
  });

  test("a joined attribute is read as its Model's attribute, each pluck in one query", async () => {
    const posts = db().model(Post).joins("user").order({ id: "asc" });

    expect(await posts.pluck("user.email")).toEqual([
      "jane@example.com",
      "jane@example.com",
      "sam@example.com",
    ]);
    expect(await posts.pluck("user.isActive")).toEqual([true, true, false]);
    expect(await posts.pluck("user.createdAt")).toEqual([
      new Date("2026-01-02T03:04:05.000Z"),
      new Date("2026-01-02T03:04:05.000Z"),
      null,
    ]);
    expect(queries).toHaveLength(3);
  });

  test("several names make tuples, the Model's own and joined ones mixed", async () => {
    const posts = db().model(Post).joins("user").order({ id: "asc" });

    // Both tables have an id and a created_at: each comes back as its own.
    expect(await posts.pluck("id", "user.id", "title", "user.email")).toEqual([
      [10, 1, "A1", "jane@example.com"],
      [11, 1, "A2", "jane@example.com"],
      [12, 2, "B1", "sam@example.com"],
    ]);
    expect(queries).toHaveLength(1);
  });

  test("a nested join's attribute is named by its whole path", async () => {
    const comments = db().model(Comment).joins({ post: "user" }).order({ id: "asc" });

    expect(await comments.pluck("body", "post.title", "post.user.email")).toEqual([
      ["on A1", "A1", "jane@example.com"],
      ["on B1", "B1", "sam@example.com"],
    ]);
  });

  test("a through join's attribute is read from the table its hops end at", async () => {
    const authors = db().model(Author).joins("notes").order({ id: "asc" });

    expect(await authors.pluck("email", "notes.body")).toEqual([
      ["jane@example.com", "on A1"],
      ["sam@example.com", "on B1"],
    ]);
  });

  test("a joined enum reads as its name", async () => {
    await harness.exec("UPDATE users SET suspended = 1 WHERE id = 2");
    const pieces = db().model(Piece).joins("author").order({ id: "asc" });

    expect(await pieces.pluck("author.standing")).toEqual(["clear", "clear", "held"]);
  });

  test("an alias reads the attribute it names", async () => {
    const pieces = db().model(Piece).joins("author").order({ id: "asc" });

    expect(await pieces.pluck("author.position")).toEqual(["admin", "admin", null]);
  });

  test("a wrong name throws before anything is sent, even from none()", async () => {
    const pieces = db().model(Piece);

    await expect(pieces.pluck("author.email")).rejects.toThrow(
      new IncompatibleRelation(
        `Piece.pluck() names "author", which the query doesn't join; join it first, with joins("author") or leftJoins("author")`,
      ),
    );
    // @ts-expect-error the type checker refuses it too
    await expect(pieces.joins("author").pluck("writer.email")).rejects.toThrow(
      new UnknownAssociation(`Piece has no association "writer"`),
    );
    // @ts-expect-error the type checker refuses it too
    await expect(pieces.joins("author").pluck("author.missing")).rejects.toThrow(
      new UnknownAttribute(`Author has no attribute "missing"`),
    );
    await expect(pieces.joins("author").pick("author.nickname")).rejects.toThrow(
      new UnknownAttribute("Author.nickname is a virtual attribute, which has no column to query"),
    );
    // @ts-expect-error the type checker refuses it too
    await expect(pieces.joins("author").none().pluck("title", "author.missing")).rejects.toThrow(
      UnknownAttribute,
    );
    expect(queries).toHaveLength(0);
  });

  test("a left join with no linked record gives null", async () => {
    const users = db().model(User).leftJoins("profile").order({ id: "asc" });

    expect(await users.pluck("email", "profile.bio")).toEqual([
      ["jane@example.com", "Writes"],
      ["sam@example.com", null],
    ]);
  });

  test("pick reads the first row's joined values, or null with none", async () => {
    const posts = db().model(Post).joins("user").order({ id: "desc" });

    expect(await posts.pick("user.email")).toBe("sam@example.com");
    expect(await posts.pick("title", "user.email")).toEqual(["B1", "sam@example.com"]);
    expect(await posts.where({ title: "none" }).pick("user.email")).toBeNull();
  });

  test("a loaded association whose query joins queries for a joined attribute", async () => {
    const author = await db().model(Author).includes("bylinedPieces").find(1);
    queries.length = 0;
    const pieces = author.bylinedPieces();

    expect(await pieces.pluck("title")).toEqual(["A1", "A2"]); // from the loaded records
    expect(queries).toHaveLength(0);
    expect(await pieces.pluck("title", "author.email")).toEqual([
      ["A1", "jane@example.com"],
      ["A2", "jane@example.com"],
    ]);
    expect(queries).toHaveLength(1);
  });

  test("distinct() removes rows whose joined values repeat", async () => {
    const posts = db().model(Post).joins("user").distinct();

    const emails = await posts.pluck("user.email");

    expect(emails).toHaveLength(2);
    expect(new Set(emails)).toEqual(new Set(["jane@example.com", "sam@example.com"]));
  });
});
