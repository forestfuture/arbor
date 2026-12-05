// A real as a JSON value carries it to its database (#775): a JSON number, or, where the database's JSON parser could round it, its text, which the database converts exactly.

/**
 * How a database is sent a real in a JSON value (#775): as a JSON `number`, or as its `text`, for
 * a database whose JSON parser can round a double its conversion from text keeps exact.
 * @unnamed
 */
export type RealsInJson = "number" | "text";

/** A real attribute's stored `cell` as a JSON value carries it in `form`. */
export function realInJson(cell: unknown, form: RealsInJson): unknown {
  return form === "text" && typeof cell === "number" ? String(cell) : cell;
}
