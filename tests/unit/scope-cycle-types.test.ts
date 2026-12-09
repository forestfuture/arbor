// Scopes that reach a Model with an association back infer their types (#838).
import { describe, expectTypeOf, test } from "vite-plus/test";
import { Model, belongsTo, hasMany, type Relation } from "../../packages/arbor/src/index.ts";

class Writer extends Model.define({ id: "integer", role: "string" }) {
  pieces = hasMany(Piece, { foreignKey: "writerId" });
}

class Piece extends Model.define({ id: "integer", writerId: "integer", title: "string" }) {
  writer = belongsTo(Writer, { foreignKey: "writerId" });

  static byAdmins = this.scope((q) => q.joins("writer").where({ writer: { role: "admin" } }));
  static mergingAdmins = this.scope((q) =>
    q.joins("writer").merge(Writer.where({ role: "admin" })),
  );
}

describe("a scope reaching a Model that has a hasMany back", () => {
  test("joined conditions on the belongsTo side keep the scope's type", () => {
    expectTypeOf(Piece.byAdmins()).toEqualTypeOf(Piece.all());
    expectTypeOf(Piece.byAdmins().mergingAdmins()).toExtend<Relation<Piece>>();
  });

  test("merging the other Model's Relation keeps the scope's type", () => {
    expectTypeOf(Piece.mergingAdmins()).toEqualTypeOf(Piece.all());
  });
});
