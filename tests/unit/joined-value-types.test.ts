import { describe, expectTypeOf, test } from "vite-plus/test";
import { belongsTo, hasMany, hasOne, Model } from "../../packages/arbor/src/index.ts";

// The names `pluck` and `pick` take for a joined Model's attributes, and the values they read
// (#441). Checked by the type checker only; the queries are never sent.

class Bio extends Model.define({
  id: { type: "integer", null: false },
  writerId: { type: "integer", null: false },
  text: "string",
}) {
  static table = "bios";
}

class Writer extends Model.define({
  id: { type: "integer", null: false },
  name: { type: "string", null: false },
  joinedAt: "datetime",
}) {
  static table = "writers";

  bio = hasOne(Bio);
  articles = hasMany(Article);
}

class Article extends Model.define({
  id: { type: "integer", null: false },
  writerId: { type: "integer", null: false },
  title: { type: "string", null: false },
}) {
  static table = "articles";

  writer = belongsTo(Writer);
}

describe("joined value types (#441)", () => {
  test("a joined attribute is its Model's type, or null", () => {
    const typeOnly = () => {
      const articles = Article.joins("writer");
      expectTypeOf(articles.pluck("title")).resolves.toEqualTypeOf<string[]>();
      expectTypeOf(articles.pluck("writer.name")).resolves.toEqualTypeOf<(string | null)[]>();
      expectTypeOf(articles.pluck("writer.joinedAt")).resolves.toEqualTypeOf<(Date | null)[]>();
      expectTypeOf(articles.pick("writer.name")).resolves.toEqualTypeOf<string | null>();
    };
    expectTypeOf(typeOnly).toBeFunction();
  });

  test("several names make a tuple, the Model's own and joined ones mixed", () => {
    const typeOnly = () => {
      const articles = Article.joins({ writer: "bio" });
      expectTypeOf(articles.pluck("id", "writer.name")).resolves.toEqualTypeOf<
        [number, string | null][]
      >();
      expectTypeOf(articles.pick("writer.name", "title")).resolves.toEqualTypeOf<
        [string | null, string] | null
      >();
    };
    expectTypeOf(typeOnly).toBeFunction();
  });

  test("a nested join's attribute is named by its whole path", () => {
    const typeOnly = () => {
      const articles = Article.joins({ writer: "bio" });
      expectTypeOf(articles.pluck("writer.bio.text")).resolves.toEqualTypeOf<(string | null)[]>();
      const writers = Writer.joins({ articles: "writer" });
      expectTypeOf(writers.pluck("articles.writer.name")).resolves.toEqualTypeOf<
        (string | null)[]
      >();
    };
    expectTypeOf(typeOnly).toBeFunction();
  });

  test("an unknown attribute or association is a compile error", () => {
    const typeOnly = () => {
      const articles = Article.joins("writer");
      // @ts-expect-error the writer has no such attribute
      void articles.pluck("writer.missing");
      // @ts-expect-error the article has no such association
      void articles.pluck("author.name");
      // @ts-expect-error in a tuple too
      void articles.pluck("id", "writer.missing");
      // @ts-expect-error and at a nested level
      void articles.pick("writer.bio.missing");
      // @ts-expect-error a path must end at an attribute
      void articles.pluck("writer");
    };
    expectTypeOf(typeOnly).toBeFunction();
  });
});
