// PROTOTYPE (#660), never merged: an insert or upsert as a tree of plain objects, which says what to write and nothing of how a database spells it.

/** A value in a statement. Every node is a plain readonly object with a `kind`. */
export type Expr = Param | ColumnRef | Incoming | Raw;

/** A value bound apart from the SQL, already stored as its column holds it (and maybe `Filtered`). */
export interface Param {
  readonly kind: "param";
  readonly value: unknown;
}

/** A column, of `table` when it's qualified (an upsert's clashing row), or bare. */
export interface ColumnRef {
  readonly kind: "column";
  readonly table?: string;
  readonly column: string;
}

/** A column of the row an upsert would have inserted: `excluded."c"`, `new.c`, `VALUE(c)`. */
export interface Incoming {
  readonly kind: "incoming";
  readonly column: string;
}

/**
 * An app's `sql` fragment: its text stays opaque SQL, but what it interpolates (a column, an
 * incoming value, a bound value) becomes nodes, so the writer quotes and numbers them.
 */
export interface Raw {
  readonly kind: "raw";
  readonly parts: readonly (string | Expr)[];
}

/** What a bulk row's cell is, as far as a writer reading it from JSON needs to know. */
export type CellType = "plain" | "binary" | "json";

/** Where an insert's rows come from. */
export type Rows = DefaultValues | Values | JsonRows;

export interface DefaultValues {
  readonly kind: "defaultValues";
}

/** One row, each value bound as itself. */
export interface Values {
  readonly kind: "values";
  readonly values: readonly Expr[];
}

/** Any number of rows bound as one JSON array of arrays, read back as the columns' cells. */
export interface JsonRows {
  readonly kind: "jsonRows";
  readonly json: Param;
  readonly cells: readonly CellType[];
}

/** A column an upsert's update sets, to what, and whether its values compare as JSON. */
export interface UpsertSet {
  readonly column: string;
  readonly value: Expr;
  readonly isJson: boolean;
}

/**
 * What an insert does when a row clashes with a unique index. `touch` is set to its incoming
 * value only when a `sets` value changes (#36), and `ownedBy` restricts the update to a clashing
 * row that already has the new row's values there (#451). Both are said as what they mean, not
 * as a CASE or a WHERE, so a database that can't write them that way (MySQL) writes its own.
 */
export type Conflict =
  | { readonly kind: "skip" }
  | {
      readonly kind: "update";
      readonly target: readonly string[];
      readonly sets: readonly UpsertSet[];
      readonly touch?: string;
      readonly ownedBy: readonly string[];
    };

/** The columns a write returns: its whole row, or these. None is `undefined`. */
export type Returning =
  | { readonly kind: "row" }
  | { readonly kind: "columns"; readonly columns: readonly string[] };

/** `INSERT`: into `table`, its `columns` from `rows`, what a clash does, and what it returns. */
export interface Insert {
  readonly kind: "insert";
  readonly table: string;
  readonly columns: readonly string[];
  readonly rows: Rows;
  readonly conflict?: Conflict;
  readonly returning?: Returning;
}

export const param = (value: unknown): Param => ({ kind: "param", value });
