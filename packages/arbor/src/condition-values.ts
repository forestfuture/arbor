// An attribute's condition as a SQL tree: equality with a value, NULL or a list, comparisons and text patterns (#745), their values converted as the attribute's and bound; and a value stored and bound as an attribute's.
import { type Attribute, noMatch } from "./attribute.ts";
import { Comparison, comparisonParts, type Operator } from "./comparisons.ts";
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

/** `cell` bound to compare with `attribute`'s column: as JSON, when it's a json attribute's. */
export function conditionParam(attribute: Attribute, cell: unknown): Param {
  const bound = param(attribute.boundCell(cell));
  return attribute.storedType === "json" ? { ...bound, isJson: true } : bound;
}

/**
 * `attr = value`, with NULL and arrays (IN) handled the way the contract specifies; with
 * `foldsCase`, both sides lowercased, a list's cells too.
 */
function equalityOf(
  { column, attribute }: Compared,
  value: unknown,
  { foldsCase = false } = {},
): Predicate {
  const side = (expr: Expr): Expr => (foldsCase ? { kind: "lowered", value: expr } : expr);
  if (value === null) return { kind: "isNull", value: column };
  if (!Array.isArray(value)) {
    const stored = attribute.conditionCell(value);
    if (stored === noMatch) return NOTHING;
    return compare("=", side(column), side(conditionParam(attribute, stored)));
  }
  const present = value
    .filter((item) => item !== null)
    .map((item) => attribute.conditionCell(item))
    .filter((item) => item !== noMatch);
  const terms: Predicate[] = [];
  if (present.length > 0) {
    const list = valueListOf(attribute, present);
    terms.push({
      kind: "inList",
      value: side(column),
      list: foldsCase ? { ...list, foldsCase } : list,
    });
  }
  if (value.includes(null)) terms.push({ kind: "isNull", value: column });
  return terms.length > 0 ? { kind: "or", terms } : NOTHING;
}

/** `attribute`'s condition cells, bound as one list, hidden from `onQuery` if it's filtered. */
export function valueListOf(attribute: Attribute, cells: readonly unknown[]): ValueList {
  const { isBinary, isFiltered, storedType } = attribute;
  return { cells, isBinary, isFiltered, storedType };
}
