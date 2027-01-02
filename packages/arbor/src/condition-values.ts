// An attribute's condition as a SQL tree: equality with a value, NULL or a list, comparisons and text patterns (#745), their values converted as the attribute's and bound; and a value stored and bound as an attribute's.
import { type Attribute, noMatch } from "./attribute.ts";
import { Comparison, comparisonParts, type Operator } from "./comparisons.ts";
import type { RowComparison } from "./query.ts";
import { TextMatch, textMatchParts } from "./text-matches.ts";
import {
  type Compare,
  type Expr,
  type Param,
  param,
  type Predicate,
  type ValueList,
} from "./sql/tree.ts";

/** A condition's column, and its attribute. */
export interface Compared {
  readonly column: Expr;
  readonly attribute: Attribute;
}

/** An attribute's condition: a comparison, a text pattern, or equality with a value or a list. */
export function attributeConditionOf(compared: Compared, value: unknown): Predicate {
  if (value instanceof Comparison) return comparisonOf(compared, value);
  if (value instanceof TextMatch) return textMatchOf(compared, value);
  return equalityOf(compared, value);
}

/**
 * `attr` holds a pattern's text where it says, the text bound as it's given; or it equals a value,
 * or one of a list's, ignoring case.
 */
function textMatchOf(compared: Compared, match: TextMatch): Predicate {
  const parts = match[textMatchParts];
  if (parts.kind === "equality") {
    const folded = (value: unknown) => compared.attribute.foldedCondition(value);
    const { value } = parts;
    const values = Array.isArray(value) ? value.map(folded) : folded(value);
    return equalityOf(compared, values, { foldsCase: true });
  }
  const { position, text, caseSensitive } = parts;
  const { isFiltered } = compared.attribute;
  return { kind: "textPattern", value: compared.column, position, text, caseSensitive, isFiltered };
}

/** `attr >= value`, `attr BETWEEN low AND high`, …, with the values converted like the attribute's. */
function comparisonOf({ column, attribute }: Compared, comparison: Comparison): Predicate {
  const { operator, values } = comparison[comparisonParts];
  const stored = values.map((value) => attribute.conditionCell(value));
  if (stored.includes(noMatch)) return NOTHING;
  const [first, second] = stored.map((cell) => conditionParam(attribute, cell));
  return COMPARISONS[operator](column, first!, second);
}

/**
 * A condition that matches no row: an empty list, or a value that can't be cast (#81), so a
 * value from a URL is never an error or a NULL match.
 */
const NOTHING: Predicate = { kind: "nothing" };

/** `left operator right`. */
const compare = (operator: Compare["operator"], left: Expr, right: Expr): Predicate => ({
  kind: "compare",
  operator,
  left,
  right,
});

/** Each comparison of a column with its values, in order: a range's two, any other's one. */
const COMPARISONS: Record<Operator, (column: Expr, first: Expr, second?: Expr) => Predicate> = {
  ">": (column, value) => compare(">", column, value),
  ">=": (column, value) => compare(">=", column, value),
  "<": (column, value) => compare("<", column, value),
  "<=": (column, value) => compare("<=", column, value),
  between: (column, low, high) => ({ kind: "between", value: column, low, high: high! }),
  betweenExcludingEnd: (column, low, high) => ({
    kind: "and",
    terms: [compare(">=", column, low), compare("<", column, high!)],
  }),
};

/** `value`, assigned to `attribute`, as its table stores it, bound: hidden from `onQuery` if it's filtered. */
export function storedParam(attribute: Attribute, value: unknown): Param {
  return param(attribute.boundCell(attribute.store(value)));
}

/**
 * `attribute`'s column, unqualified, holding `cell`, a cell as its table stores it, bound: a
 * record's own write finds its row by its key and its lock version this way.
 */
export function columnHolds(attribute: Attribute, cell: unknown): Predicate {
  const column: Expr = { kind: "column", column: attribute.column };
  return compare("=", column, conditionParam(attribute, cell));
}

/** `stored` bound to compare with `attribute`'s column: as JSON, when it's a json attribute's. */
export function conditionParam(attribute: Attribute, stored: unknown): Param {
  return cellParam(attribute, attribute.toCell(stored));
}

/** `cell`, as `attribute`'s column holds it, bound to compare with it. */
export function cellParam(attribute: Attribute, cell: unknown): Param {
  const bound = param(attribute.bindable(cell));
  return attribute.storedType === "json" ? { ...bound, isJson: true } : bound;
}

/**
 * `attr = value`. Where an encrypted attribute's column may hold plain text (#651), it's compared
 * exactly too, letter case included, as ciphertext is: both comparisons take every cell, the one
 * in the column's own collation first, so its index finds the rows.
 */
function equalityOf(compared: Compared, value: unknown, options?: EqualityOptions): Predicate {
  const held = cellEquality(compared, value, options);
  if (value === null || !compared.attribute.isMaybePlain) return held;
  const exact: Expr = { kind: "exactText", value: compared.column };
  return { kind: "and", terms: [held, cellEquality({ ...compared, column: exact }, value)] };
}

/** Whether an equality ignores case. */
interface EqualityOptions {
  readonly foldsCase?: boolean;
}

/**
 * `attr = value`, with NULL and arrays (IN) handled the way the contract specifies; with
 * `foldsCase`, both sides lowercased, a list's cells too.
 */
function cellEquality(
  { column, attribute }: Compared,
  value: unknown,
  { foldsCase = false }: EqualityOptions = {},
): Predicate {
  if (value === null) return { kind: "isNull", value: column };
  const side = (expr: Expr): Expr => (foldsCase ? { kind: "lowered", value: expr } : expr);
  if (Array.isArray(value)) {
    const terms = value.includes(null) ? [{ kind: "isNull" as const, value: column }] : [];
    const cells = cellsMatching(attribute, value);
    if (cells.length === 0) return terms.length > 0 ? { kind: "or", terms } : NOTHING;
    const listed = inList({ column: side(column), attribute }, cells, foldsCase);
    return { kind: "or", terms: [listed, ...terms] };
  }
  const [cell, ...others] = cellsMatching(attribute, [value]);
  if (cell === undefined) return NOTHING;
  // Several for an encrypted attribute whose key is being rotated (#651): any of them matches.
  if (others.length > 0) return inList({ column, attribute }, [cell, ...others]);
  return compare("=", side(column), side(cellParam(attribute, cell)));
}

/** The cells rows holding any of `values` have: none for `null`, or for one that can't be cast. */
function cellsMatching(attribute: Attribute, values: readonly unknown[]): readonly unknown[] {
  return values
    .filter((value) => value !== null)
    .map((value) => attribute.conditionCell(value))
    .filter((stored) => stored !== noMatch)
    .flatMap((stored) => attribute.cellsHolding(stored));
}

/** `column` holds one of `cells`, as its attribute's column holds them; `foldsCase` ignores their case. */
function inList(
  { column, attribute }: Compared,
  cells: readonly unknown[],
  foldsCase = false,
): Predicate {
  const list = valueListOf(attribute, cells);
  return { kind: "inList", value: column, list: foldsCase ? { ...list, foldsCase } : list };
}

/**
 * The columns hold one of `rows`, each a value for each of them, bound as one value (#650). A row
 * with a value no cell can match (null, or one that can't be cast) matches nothing, so it's left out.
 */
export function amongRowsOf(
  compared: readonly Compared[],
  rows: readonly (readonly unknown[])[],
): Predicate {
  const cells = rows
    .map((row) =>
      compared.map(({ attribute }, index) => {
        const value = row[index];
        return value === null || value === undefined ? noMatch : attribute.conditionCell(value);
      }),
    )
    .filter((row) => !row.includes(noMatch));
  if (cells.length === 0) return NOTHING;
  return {
    kind: "inRows",
    value: { kind: "row", values: compared.map(({ column }) => column) },
    table: compared[0]!.attribute.table,
    columns: compared.map(({ attribute }) => attribute),
    rows: cells.map((row) => row.map((cell, index) => compared[index]!.attribute.toCell(cell))),
    isFiltered: compared.some(({ attribute }) => attribute.isFiltered),
  };
}

/**
 * The columns together compared with a value for each of them (#650). A value no cell can match
 * matches nothing, as in any other comparison.
 */
export function rowComparisonOf(
  compared: readonly Compared[],
  { operator, values }: RowComparison,
): Predicate {
  const cells = compared.map(({ attribute }, index) => attribute.conditionCell(values[index]));
  if (cells.includes(noMatch)) return NOTHING;
  return {
    kind: "compareRows",
    operator,
    left: compared.map(({ column }) => column),
    right: compared.map(({ attribute }, index) => conditionParam(attribute, cells[index])),
  };
}

/** Cells as `attribute`'s column holds them, bound as one list, hidden from `onQuery` if it's filtered. */
export function valueListOf(attribute: Attribute, cells: readonly unknown[]): ValueList {
  const { isBinary, isFiltered, storedType } = attribute;
  return { cells, isBinary, isFiltered, storedType };
}
