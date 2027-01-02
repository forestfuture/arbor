// A statement as a tree of plain objects, which says what to write and nothing of how a database spells it (ADR-0026): what the compiler builds and a SqlWriter writes.
import type { AttributeType } from "../metadata.ts";

/**
 * A statement's tree. Every node is a plain readonly object with a `kind`.
 * @unnamed
 */
export type SqlTree = Insert | Select | Aggregation | Update | Delete;

/**
 * A bulk removal (a DELETE, or an UPDATE nullifying a key) and the counter caches it changes
 * (#61), as one statement: `decrements` take each counter down by the rows it removed
 * (`RemovedCount`), and the statement returns one row, whose `removed` is how many.
 * @unnamed
 */
export interface CountedRemoval {
  readonly kind: "countedRemoval";
  readonly removal: Update | Delete;
  readonly decrements: readonly Update[];
}

/**
 * A value in a statement.
 * @unnamed
 */
export type Expr =
  | Row
  | Param
  | ColumnRef
  | Incoming
  | Raw
  | AllColumns
  | AsText
  | ExactText
  | LinkedKey
  | PlaceInList
  | Aggregate
  | Literal
  | Subquery
  | Counter
  | RemovedCount
  | Lowered;

/**
 * A value bound apart from the SQL, already stored as its column holds it (and maybe `Filtered`).
 * `isJson` marks a json attribute's value in a condition, which a database that compares JSON
 * apart from its text reads as JSON (#697).
 * @unnamed
 */
export interface Param {
  readonly kind: "param";
  readonly value: unknown;
  readonly isJson?: boolean;
}

/**
 * Several values compared together, in parentheses: a composite key's columns (#650).
 * @unnamed
 */
export interface Row {
  readonly kind: "row";
  readonly values: readonly Expr[];
}

/** `value` lowercased by the database's `lower()`: a side of an equality ignoring case (#745). */
export interface Lowered {
  readonly kind: "lowered";
  readonly value: Expr;
}

/** A column, of `table` when it's qualified (an upsert's clashing row), or bare. */
export interface ColumnRef {
  readonly kind: "column";
  readonly table?: string;
  readonly column: string;
}

/** A column of the row an upsert would have inserted: `excluded."c"` on SQLite and Postgres. */
export interface Incoming {
  readonly kind: "incoming";
  readonly column: string;
}

/**
 * An app's `sql` fragment: its text stays opaque SQL, but what it interpolates (a column, an
 * incoming value, a bound value) becomes nodes, so the writer quotes and binds them.
 * @unnamed
 */
export interface Raw {
  readonly kind: "raw";
  readonly parts: readonly (string | Expr)[];
}

/** Every column of `table`, or of the statement's one table: its whole row. */
export interface AllColumns {
  readonly kind: "allColumns";
  readonly table?: string;
}

/**
 * `value` as text: a mixed-type link compares its sides as text (#596).
 * @unnamed
 */
export interface AsText {
  readonly kind: "asText";
  readonly value: Expr;
}

/**
 * `value` as text that equals only the same characters, whatever its column's collation ignores:
 * how an encrypted attribute's cell is compared where ciphertext and plain text meet (#651).
 * @unnamed
 */
export interface ExactText {
  readonly kind: "exactText";
  readonly value: Expr;
}

/**
 * A column as its table holds it: what a writer casting it needs to know.
 * @unnamed
 */
export interface StoredColumn {
  readonly table: string;
  readonly column: string;
  readonly storedType: AttributeType;
}

/**
 * A link's `key`, of `keyColumn`, selected to compare with `linked`'s column: a key of the same
 * kind, though a number may be of another type or width (#625).
 * @unnamed
 */
export interface LinkedKey {
  readonly kind: "linkedKey";
  readonly key: Expr;
  readonly keyColumn: StoredColumn;
  readonly linked: StoredColumn;
}

/**
 * `value`'s place in `list`, for `inOrderOf` (#350): earlier cells sort first, a NULL among them
 * included, and a value not in it is NULL.
 * @unnamed
 */
export interface PlaceInList {
  readonly kind: "placeInList";
  readonly value: Expr;
  readonly list: ValueList;
}

/**
 * An aggregate of the rows' values: of `operand`, or a count of the rows without one, of
 * `distinct` values only when it's set. A sum of no values is 0.
 * @unnamed
 */
export interface Aggregate {
  readonly kind: "aggregate";
  readonly function: "count" | "sum" | "average" | "minimum" | "maximum";
  readonly distinct: boolean;
  readonly operand?: Expr;
}

/** A number, or NULL, written as itself. */
export interface Literal {
  readonly kind: "literal";
  readonly value: number | null;
}

/** The one value a select's one row has, in parentheses. */
export interface Subquery {
  readonly kind: "subquery";
  readonly select: Select | Aggregation;
}

/**
 * A counter's new value: `column`'s value, a NULL counting as 0, changed by `by`, so writes made
 * at the same time all count (#351).
 */
export interface Counter {
  readonly kind: "counter";
  readonly column: string;
  readonly change: "+" | "-";
  readonly by: Expr;
}

/** How many rows a counted removal removed: what its decrements take away. */
export interface RemovedCount {
  readonly kind: "removedCount";
}

/**
 * What a bulk row's cell is, as far as a writer reading it from JSON needs to know.
 * @unnamed
 */
export type CellType = "plain" | "binary" | "json";

/**
 * Where an insert's rows come from.
 * @unnamed
 */
export type Rows = DefaultValues | Values | JsonRows;

/** No columns: the row is every column's default. */
export interface DefaultValues {
  readonly kind: "defaultValues";
}

/** One row, each value bound as itself. */
export interface Values {
  readonly kind: "values";
  readonly values: readonly Expr[];
}

/**
 * Any number of rows bound as one JSON array of arrays, read back as the columns' cells: each
 * cell's kind, and the type its column holds it as, which a database that reads JSON into typed
 * columns names (#697).
 * @unnamed
 */
export interface JsonRows {
  readonly kind: "jsonRows";
  readonly json: Param;
  readonly cells: readonly CellType[];
  readonly storedTypes: readonly AttributeType[];
  /** How many rows the JSON value holds. */
  readonly count: number;
}

/**
 * A column an update sets, and to what.
 * @unnamed
 */
export interface ColumnSet {
  readonly column: string;
  readonly value: Expr;
}

/**
 * A column an upsert's update sets, to what, and whether its values compare as JSON, or as text,
 * which a database whose comparisons may ignore case compares exactly (#697).
 * @unnamed
 */
export interface UpsertSet extends ColumnSet {
  readonly isJson: boolean;
  readonly isText: boolean;
}

/** An insert's clash skipped: `ON CONFLICT DO NOTHING`. */
export interface SkipConflict {
  readonly kind: "skip";
}

/**
 * An insert's clash on `target` updating the clashing row with `sets`. `touch` is set to its
 * incoming value only when a `sets` value changes (#36), and `ownedBy` restricts the update to a
 * clashing row that already has the new row's values there (#451). Both say what they mean, not
 * a CASE or a WHERE, so a database that can't write them that way writes its own.
 */
export interface UpdateConflict {
  readonly kind: "update";
  readonly target: readonly string[];
  readonly sets: readonly UpsertSet[];
  readonly touch?: string;
  readonly ownedBy: readonly OwnedColumn[];
}

/**
 * A column an upsert's clashing row must share with the new row (#451), and whether it holds text.
 * @unnamed
 */
export interface OwnedColumn {
  readonly column: string;
  readonly isText: boolean;
}

/**
 * What an insert does when a row clashes with a unique index.
 * @unnamed
 */
export type Conflict = SkipConflict | UpdateConflict;

/**
 * The columns a write returns: its whole row, or these. None is `undefined`.
 * @unnamed
 */
export type Returning = (
  | { readonly kind: "row" }
  | { readonly kind: "columns"; readonly columns: readonly string[] }
) & {
  /**
   * Whether the write returns these because none were asked for: a database that can't say
   * which rows a bulk insert made may then return none (#697).
   */
  readonly isDefault?: boolean;
};

/**
 * `INSERT`: into `table`, its `columns` from `rows`, what a clash does, and what it returns. `keys`
 * are the table's primary key columns, by which a database without `RETURNING` reads its rows back.
 * @unnamed
 */
export interface Insert {
  readonly kind: "insert";
  readonly table: string;
  readonly keys: readonly string[];
  readonly columns: readonly string[];
  readonly rows: Rows;
  readonly conflict?: Conflict;
  readonly returning?: Returning;
}

/**
 * `UPDATE`: `table`'s rows that `target` finds, each column of `sets` set, or what an `sql`
 * fragment sets, which is its own text; and what it returns.
 * @unnamed
 */
export interface Update {
  readonly kind: "update";
  readonly table: string;
  readonly sets: readonly ColumnSet[] | Raw;
  readonly target: Target;
  readonly returning?: Returning;
}

/**
 * `DELETE`: `table`'s rows that `target` finds.
 * @unnamed
 */
export interface Delete {
  readonly kind: "delete";
  readonly table: string;
  readonly target: Target;
}

/**
 * A record's write that must change its row (an update or a delete by its key and `lockVersion`,
 * #357), checked so the whole atomic batch fails when it changed none, with an error whose
 * message holds `marker`. A database writes it as one statement or several, the write's result
 * first.
 * @unnamed
 */
export interface GuardedWrite {
  readonly kind: "guardedWrite";
  readonly write: Update | Delete;
  readonly marker: Param;
}

/**
 * The rows an update or a delete writes.
 * @unnamed
 */
export type Target = Matching | Picked;

/** The rows every one of `conditions` keeps: every row, with none. */
export interface Matching {
  readonly kind: "matching";
  readonly conditions: readonly Predicate[];
}

/**
 * The rows whose `keys` columns are among the values `select` lists: the rows its limit, offset or
 * joins pick, which an update's or a delete's own conditions can't say. A database that refuses
 * a limited subquery, or one of the table it writes, writes it as a derived table.
 * @unnamed
 */
export interface Picked {
  readonly kind: "picked";
  readonly keys: readonly string[];
  readonly select: Select;
}

/**
 * A value a select lists, and the name it's read back by.
 * @unnamed
 */
export interface SelectItem {
  readonly value: Expr;
  readonly alias?: string;
}

/**
 * A condition on a row. An `sql` fragment is one in parentheses, so its precedence is its own, as
 * is every `and`, `or`, `not` and subquery.
 * @unnamed
 */
export type Predicate =
  | And
  | Or
  | Not
  | Compare
  | CompareRows
  | Between
  | IsNull
  | Nothing
  | InList
  | InRows
  | In
  | Exists
  | TextPattern
  | Raw;

/** Every term holds; with none, every row does. */
export interface And {
  readonly kind: "and";
  readonly terms: readonly Predicate[];
}

/** Any term holds. */
export interface Or {
  readonly kind: "or";
  readonly terms: readonly Predicate[];
}

/** The term doesn't hold. */
export interface Not {
  readonly kind: "not";
  readonly term: Predicate;
}

/** `left` compared with `right`. */
export interface Compare {
  readonly kind: "compare";
  readonly operator: "=" | ">" | ">=" | "<" | "<=";
  readonly left: Expr;
  readonly right: Expr;
}

/**
 * How several values together are compared with as many others.
 * @unnamed
 */
export type RowOperator = ">" | ">=" | "<" | "<=";

/**
 * `left`'s values together compared with `right`'s, as many, the first that differs deciding
 * (#650): a composite key's columns with a key.
 * @unnamed
 */
export interface CompareRows {
  readonly kind: "compareRows";
  readonly operator: RowOperator;
  readonly left: readonly Expr[];
  readonly right: readonly Expr[];
}

/** `value` from `low` to `high`, both included. */
export interface Between {
  readonly kind: "between";
  readonly value: Expr;
  readonly low: Expr;
  readonly high: Expr;
}

/** `value` is NULL. */
export interface IsNull {
  readonly kind: "isNull";
  readonly value: Expr;
}

/** No row: an empty list, or a value its column can't hold (#81). */
export interface Nothing {
  readonly kind: "nothing";
}

/**
 * `value` is one of `list`'s cells.
 * @unnamed
 */
export interface InList {
  readonly kind: "inList";
  readonly value: Expr;
  readonly list: ValueList;
}

/**
 * `value`, a row of `table`'s `columns`, is one of `rows`, each a cell for each of them (#650): bound as
 * one value, or one for each column, and hidden from `onQuery` when `isFiltered`.
 * @unnamed
 */
export interface InRows {
  readonly kind: "inRows";
  readonly value: Row;
  readonly table: string;
  readonly columns: readonly RowColumn[];
  readonly rows: readonly (readonly unknown[])[];
  readonly isFiltered: boolean;
}

/**
 * A column of `InRows`, as a writer binding its cells needs to know it.
 * @unnamed
 */
export interface RowColumn {
  readonly column: string;
  readonly storedType: AttributeType;
  readonly isBinary: boolean;
  readonly isFiltered: boolean;
}

/**
 * `value`, text, holds `text` at `position` (#745), every character of it matched literally:
 * written as each database matches a pattern. Without `caseSensitive`, case is ignored, both sides
 * lowercased as the database's `lower()` does; with it, the match is as `=`'s on the column.
 * `isFiltered` hides the text from `onQuery`.
 * @unnamed
 */
export interface TextPattern {
  readonly kind: "textPattern";
  readonly value: Expr;
  readonly text: string;
  readonly position: "contains" | "startsWith" | "endsWith";
  readonly caseSensitive: boolean;
  readonly isFiltered: boolean;
}

/** `value` is one of the values a subquery selects. */
export interface In {
  readonly kind: "in";
  readonly value: Expr;
  readonly subquery: Select | Limited;
}

/** A select finds a row. */
export interface Exists {
  readonly kind: "exists";
  readonly select: Select;
}

/**
 * A subquery whose limit or offset picks its rows, which a database that refuses a limit in an
 * `IN` subquery writes as a derived table.
 * @unnamed
 */
export interface Limited {
  readonly kind: "limited";
  readonly select: Select;
}

/**
 * Cells bound as one value, whatever their number, so any length fits a statement's limits: in
 * the form its database's writer reads them back from, hidden from `onQuery` when `isFiltered`
 * (#83). Bytes are cells JSON can't hold (#20).
 * @unnamed
 */
export interface ValueList {
  readonly cells: readonly unknown[];
  readonly isBinary: boolean;
  readonly isFiltered: boolean;
  /** The type its column holds the cells as, which a database reading them into a typed column names (#697). */
  readonly storedType: AttributeType;
  /** Each cell is lowercased by the database's `lower()` as it's read: a list compared ignoring case (#745). */
  readonly foldsCase?: boolean;
}

/**
 * An order's term: a value, ascending or descending, with its NULLs first or last if given.
 * @unnamed
 */
export interface Ordered {
  readonly kind: "ordered";
  readonly value: Expr;
  readonly direction: "asc" | "desc";
  readonly nulls?: "first" | "last";
}

/**
 * What a select is ordered by: a value, or an `sql` fragment that says its own direction.
 * @unnamed
 */
export type OrderTerm = Ordered | Raw;

/**
 * `SELECT`: its `columns` (`distinct` ones) from `from` (or, with none, of one row of their own),
 * the rows every one of `where`'s conditions keeps (every row, with none), in `order`, and the
 * `limit` and `offset` that pick them.
 * @unnamed
 */
export interface Select {
  readonly kind: "select";
  readonly distinct: boolean;
  readonly columns: readonly SelectItem[];
  readonly from?: string;
  readonly joins: readonly Join[];
  readonly where: readonly Predicate[];
  readonly groupBy?: GroupBy;
  readonly order: readonly OrderTerm[];
  readonly limit?: Param;
  readonly offset?: Param;
}

/**
 * Rows grouped by the select's first `keyCount` listed values, by position, and the groups
 * `having` keeps.
 * @unnamed
 */
export interface GroupBy {
  readonly keyCount: number;
  readonly having: readonly Predicate[];
}

/**
 * One value of a select's rows, its `aggregate`, over the select as a subquery: a count read
 * back as `count`, any other calculation as `value`.
 * @unnamed
 */
export interface Aggregation {
  readonly kind: "aggregation";
  readonly aggregate: Aggregate;
  readonly of: Select;
}

/**
 * A joined table, by its `alias` when its name is taken, and the conditions that join its rows.
 * @unnamed
 */
export interface Join {
  readonly kind: "inner" | "leftOuter";
  readonly table: string;
  readonly alias?: string;
  readonly on: readonly Predicate[];
}

/** A table's primary key as one value: its column, or a row of a composite key's. */
export function keyOf(columns: readonly string[]): Expr {
  return rowOf(columns.map((column) => ({ kind: "column", column })));
}

/** `values` as one: the one there is, or several in a row. */
export function rowOf(values: readonly Expr[]): Expr {
  return values.length === 1 ? values[0]! : { kind: "row", values };
}

/** A bound value's node. */
export const param = (value: unknown): Param => ({ kind: "param", value });

/**
 * A select of one `value`, from `from` when it's given, of the rows every one of `where`'s
 * conditions keeps: no join, order or limit.
 */
export const selectValue = (
  value: Expr,
  { from, where = [] }: { from?: string; where?: readonly Predicate[] } = {},
): Select => ({
  kind: "select",
  distinct: false,
  columns: [{ value }],
  ...(from !== undefined && { from }),
  joins: [],
  where,
  order: [],
});

/** What a writer reading a cell of `storedType` from JSON needs to know of it. */
export function cellTypeOf(storedType: AttributeType): CellType {
  return storedType === "binary" || storedType === "json" ? storedType : "plain";
}
