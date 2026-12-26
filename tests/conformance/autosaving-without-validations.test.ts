import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import {
  belongsTo,
  hasMany,
  hasOne,
  Model,
  RecordInvalid,
} from "../../packages/arbor/src/index.ts";
import { openHarness, type Harness } from "../support/harness.ts";

/** The comments validated, by body. */
const validated: string[] = [];

class Author extends Model.define({
  id: { type: "integer", null: false },
  email: { type: "string", null: false },
  role: "string",
}) {
  static table = "users";
  posts = hasMany(Post, { foreignKey: "userId" });
  drafts = hasMany(Draft, { foreignKey: "userId", autosave: true });
  profile = hasOne(Profile, { foreignKey: "userId" });
  bio = hasOne(Profile, { foreignKey: "userId", autosave: true });

  static {
    this.validates("role", { presence: true });
  }
}

/** Saved with its author only while it's new. */
class Post extends Model.define({
  id: { type: "integer", null: false },
  userId: "integer",
  title: { type: "string", null: false },
}) {
  static table = "posts";
  author = belongsTo(Author, { foreignKey: "userId" });

  static {
    this.validates("title", { length: { minimum: 4 } });
  }
}

/** A post that saves its author's changes with it. */
class Column extends Model.define({
  id: { type: "integer", null: false },
  userId: "integer",
  title: { type: "string", null: false },
}) {
  static table = "posts";
  author = belongsTo(Author, { foreignKey: "userId", autosave: true });
}

/** Saved with its author whenever it changed. */
class Draft extends Model.define({
  id: { type: "integer", null: false },
  userId: "integer",
  title: { type: "string", null: false },
}) {
  static table = "posts";
  comments = hasMany(Comment, { foreignKey: "postId" });
  notes = hasMany(Comment, { foreignKey: "postId", autosave: true });

  static {
    this.validates("title", { length: { minimum: 4 } });
  }
}

class Comment extends Model.define({
  id: { type: "integer", null: false },
  postId: "integer",
  body: "string",
}) {
  static table = "comments";

  static {
    this.validates("body", { presence: true });
    this.beforeValidation((comment) => void validated.push(comment.body ?? "blank"));
  }
}

class Profile extends Model.define({
  id: { type: "integer", null: false },
  userId: "integer",
  bio: "string",
}) {
  static table = "profiles";

  static {
    this.validates("bio", { presence: true });
  }
}

describe("the records save({ validate: false }) saves with their owner", () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeEach(async () => {
    await harness.reset("comments", "profiles", "posts", "users");
    validated.length = 0;
  });

  /** An author whose missing role its rule refuses. */
  const buildAuthor = () => harness.connect().model(Author).build({ email: "jane@example.com" });

  /** The titles stored in `posts`, in order. */
  const titles = async () =>
    (await harness.exec("SELECT title FROM posts ORDER BY title")).map(({ title }) => title);

  test("through autosave: true, a new record skips its validations", async () => {
    const author = buildAuthor();
    author.drafts().build({ title: "Hi" });

    expect(await author.save({ validate: false })).toBe(true);

    expect(await titles()).toEqual(["Hi"]);
  });

  test("through autosave: true, a changed record skips its validations", async () => {
    const author = buildAuthor();
    author.drafts().build({ title: "Soups" });
    await author.save({ validate: false });
    const [draft] = await author.drafts().toArray();
    draft!.title = "Hi";

    expect(await author.save({ validate: false })).toBe(true);

    expect(await titles()).toEqual(["Hi"]);
  });

  test("through autosave: true, a record's old errors are cleared", async () => {
    const author = buildAuthor();
    const draft = author.drafts().build({ title: "Hi" });
    await author.isValid();
    expect(draft.errors.isEmpty()).toBe(false);

    await author.save({ validate: false });

    expect(draft.errors.isEmpty()).toBe(true);
  });

  test("through autosave: true at every level, a record skips its validations", async () => {
    const author = buildAuthor();
    author.drafts().build({ title: "Hi" }).notes().build();

    expect(await author.save({ validate: false })).toBe(true);

    expect(await harness.connect().model(Comment).count()).toBe(1);
    expect(validated).toEqual([]);
  });

  test("through a hasOne with autosave: true, a new record skips its validations", async () => {
    const author = buildAuthor();
    author.bio.build();

    expect(await author.save({ validate: false })).toBe(true);

    expect(await harness.connect().model(Profile).count()).toBe(1);
  });

  test("through a belongsTo with autosave: true, a changed record skips its validations", async () => {
    const database = harness.connect();
    const column = database.model(Column).build({ title: "Soups" });
    const author = database.model(Author).build({ email: "jane@example.com" });
    column.author.set(author);
    await column.save({ validate: false });
    author.email = "sam@example.com";

    expect(await column.save({ validate: false })).toBe(true);

    expect((await database.model(Author).find(author.id)).email).toBe("sam@example.com");
  });

  test("through a plain hasMany, an invalid saved record pushed onto a new owner refuses the save", async () => {
    const database = harness.connect();
    const owner = await database
      .model(Author)
      .createOrThrow({ email: "sam@example.com", role: "editor" });
    const post = database.model(Post).build({ userId: owner.id, title: "Hi" });
    await post.save({ validate: false });
    const author = database.model(Author).build({ email: "jane@example.com" });
    await author.posts().push(post);

    expect(await author.save({ validate: false })).toBe(false);

    expect(author.errors.toArray()).toMatchObject([{ attribute: "posts", type: "invalid" }]);
  });

  test("through a plain hasMany, an invalid new record refuses the save", async () => {
    const author = buildAuthor();
    const post = author.posts().build({ title: "Hi" });

    expect(await author.save({ validate: false })).toBe(false);

    expect(author.errors.toArray()).toMatchObject([{ attribute: "posts", type: "invalid" }]);
    expect(post.errors.get("title")).toEqual(["is too short (minimum is 4 characters)"]);
    expect(await harness.connect().model(Author).count()).toBe(0);
  });

  test("through a plain hasMany, a valid new record is saved", async () => {
    const author = buildAuthor();
    author.posts().build({ title: "Soups" });

    expect(await author.save({ validate: false })).toBe(true);

    expect(await titles()).toEqual(["Soups"]);
  });

  test("through a plain hasOne, an invalid new record refuses the save", async () => {
    const author = buildAuthor();
    author.profile.build();

    await expect(author.saveOrThrow({ validate: false })).rejects.toThrow(RecordInvalid);

    expect(author.errors.toArray()).toMatchObject([{ attribute: "profile", type: "invalid" }]);
  });

  test("through a plain belongsTo, an invalid new record refuses the save", async () => {
    const database = harness.connect();
    const post = database.model(Post).build({ title: "Soups" });
    post.author.set(database.model(Author).build({ email: "jane@example.com" }));

    expect(await post.save({ validate: false })).toBe(false);

    expect(post.errors.toArray()).toMatchObject([{ attribute: "author", type: "invalid" }]);
  });

  test("a new record under an autosave: true one is validated", async () => {
    const author = buildAuthor();
    const draft = author.drafts().build({ title: "Hi" });
    draft.comments().build();

    expect(await author.save({ validate: false })).toBe(false);

    expect(author.errors.toArray()).toMatchObject([
      { attribute: "drafts.comments", type: "invalid" },
    ]);
    expect(await titles()).toEqual([]);
  });

  test("a new record is validated once", async () => {
    const author = buildAuthor();
    const draft = author.drafts().build({ title: "Hi" });
    draft.comments().build({ body: "Lovely" });

    await author.save({ validate: false });

    expect(validated).toEqual(["Lovely"]);
  });

  test("in a batch, an invalid new record throws RecordInvalid", async () => {
    const database = harness.connect();
    const post = database.model(Post).build({ title: "Hi" });
    const author = database.model(Author).build({ email: "jane@example.com" });
    post.author.set(author);

    await expect(database.batch((b) => [b.save(post, { validate: false })])).rejects.toThrow(
      RecordInvalid,
    );

    expect(post.errors.toArray()).toMatchObject([{ attribute: "author", type: "invalid" }]);
  });
});
