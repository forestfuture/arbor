import { describe, expect, test } from "vite-plus/test";
import { Model, sql } from "../../packages/arbor/src/index.ts";
import { connect } from "../../packages/arbor/src/adapters/d1/index.ts";

// A base class whose own `schema` is undefined holds no generated schema: its Models read as
// hand-declared ones do, with no schema's settings (#917).
class Base extends Model {
  static override schema = undefined;
}

class Note extends Base.define({ id: { type: "integer", null: false }, title: "string" }) {
  static table = "notes";
}

// No D1 needed: compiling a Relation never queries.
const notes = connect({} as never).model(Note);

describe("a base class whose own schema is undefined", () => {
  test("binds a bare Date in a fragment as ISO text", () => {
    const at = new Date("2026-01-02T03:04:05.000Z");

    const { params } = notes.where(sql`title < ${at}`).toSql();

    expect(params).toEqual(["2026-01-02T03:04:05.000Z"]);
  });
});
