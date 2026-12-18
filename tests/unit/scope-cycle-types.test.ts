// Scopes that reach a Model with an association back infer their types (#838).
import { describe, expectTypeOf, test } from "vite-plus/test";
import { Model, belongsTo, hasMany, type Relation } from "../../packages/arbor/src/index.ts";

class Writer extends Model.define({ id: "integer", role: "string" }) {
  pieces = hasMany(Piece, { foreignKey: "writerId" });
  notes = hasMany(Note, { through: "pieces" });

  static withTitled = this.scope((q) => q.joins("pieces").where({ pieces: { title: "Draft" } }));
}

class Piece extends Model.define({ id: "integer", writerId: "integer", title: "string" }) {
  writer = belongsTo(Writer, { foreignKey: "writerId" });
  notes = hasMany(Note, { foreignKey: "pieceId" });

  static byAdmins = this.scope((q) => q.joins("writer").where({ writer: { role: "admin" } }));
  static mergingAdmins = this.scope((q) =>
    q.joins("writer").merge(Writer.where({ role: "admin" })),
  );
}

class Note extends Model.define({ id: "integer", pieceId: "integer" }) {
  piece = belongsTo(Piece, { foreignKey: "pieceId" });

  static ofAdmins = this.scope((q) =>
    q.joins({ piece: "writer" }).where({ piece: { writer: { role: "admin" } } }),
  );
  static ofTitledWriters = this.scope((q) => q.merge(Writer.withTitled()));
}

// Each check is a function that's never called: only its types are tested.
describe("a scope reaching a Model that has a hasMany back", () => {
  test("joined conditions on the belongsTo side keep the scope's type", () => {
    const check = () => {
      expectTypeOf(Piece.byAdmins()).toEqualTypeOf(Piece.all());
      expectTypeOf(Piece.byAdmins().mergingAdmins()).toExtend<Relation<Piece>>();
    };

    expectTypeOf(check).toBeFunction();
  });

  test("merging the other Model's Relation keeps the scope's type", () => {
    const check = () => {
      expectTypeOf(Piece.mergingAdmins()).toEqualTypeOf(Piece.all());
    };

    expectTypeOf(check).toBeFunction();
  });

  test("joined conditions on the hasMany side keep the scope's type", () => {
    const check = () => {
      expectTypeOf(Writer.withTitled()).toEqualTypeOf(Writer.all());
    };

    expectTypeOf(check).toBeFunction();
  });

  test("nested joins through the Model reaching back keep the scope's type", () => {
    const check = () => {
      expectTypeOf(Note.ofAdmins()).toEqualTypeOf(Note.all());
    };

    expectTypeOf(check).toBeFunction();
  });

  test("merging a scope that reaches back keeps the scope's type", () => {
    const check = () => {
      expectTypeOf(Note.ofTitledWriters()).toEqualTypeOf(Note.all());
      expectTypeOf(Note.ofAdmins().ofTitledWriters()).toExtend<Relation<Note>>();
    };

    expectTypeOf(check).toBeFunction();
  });
});

describe("an association to a Model whose scopes reach back", () => {
  test("a hasMany's Relation has its target's scopes", () => {
    const check = () => {
      expectTypeOf(new Writer().pieces().byAdmins()).toExtend<Relation<Piece>>();
    };

    expectTypeOf(check).toBeFunction();
  });

  test("a through association's Relation has its target's scopes", () => {
    const check = () => {
      expectTypeOf(new Writer().notes().ofAdmins()).toExtend<Relation<Note>>();
    };

    expectTypeOf(check).toBeFunction();
  });
});
