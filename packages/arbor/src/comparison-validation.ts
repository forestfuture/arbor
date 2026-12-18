// The `comparison` validator (#342): a value against bounds given as values or functions of the record, and the order checks it shares with `numericality`.
import { withArticle } from "./attribute.ts";
import { isBlank } from "./blank.ts";
import { orderDecimal } from "./decimal-values.ts";
import { FILTERED } from "./filtering.ts";
import type { Failure } from "./errors-collection.ts";
import type { ValidationSubject } from "./validations.ts";
import type { NumberType, StoredTypeOf, UnorderedType } from "./calculations.ts";
import type { AnyCustomType } from "./custom-types.ts";
import type { EnumValues } from "./enum-values.ts";

/** What `comparison` compares: numbers with numbers, strings with strings, Dates by their time. */
export type Comparable = number | string | Date;

/**
 * What compares with an attribute declared as `S` whose value is `V`: by its declared type
 * (#828), or where that doesn't decide, by its value (#804): numbers with a number, Dates with a
 * Date, and numbers or strings with a string, since a decimal's value is text too.
 * @unnamed
 */
type ComparableWith<V, S = never> =
  unknown extends DeclaredBound<S>
    ? [V] extends [number]
      ? number
      : [V] extends [Date]
        ? Date
        : [V] extends [string]
          ? number | string
          : Comparable
    : DeclaredBound<S>;

/**
 * The bounds an attribute declared as `S` compares with (#828): numbers for an integer or real,
 * numbers or decimal text for a decimal, Dates for a datetime, strings for the other text types,
 * and none for a boolean, json or binary attribute. `unknown` where the spec doesn't decide: no
 * spec (a record type that isn't known), an enum's names, or a custom type's value.
 * @unnamed
 */
export type DeclaredBound<S> = [S] extends [never] ? unknown : DeclaredBoundOf<S>;

/** `DeclaredBound` of each of the specs `S`, for a union of attributes. */
type DeclaredBoundOf<S> = S extends { enum: EnumValues }
  ? unknown
  : (S extends { type: infer T } ? T : S) extends AnyCustomType
    ? unknown
    : StoredTypeOf<S> extends Exclude<NumberType, "decimal">
      ? number
      : StoredTypeOf<S> extends "decimal"
        ? number | string
        : StoredTypeOf<S> extends "datetime"
          ? Date
          : StoredTypeOf<S> extends UnorderedType
            ? never
            : string;

/**
 * A bound: a value, or a function of the record being validated (`(event) => event.startsAt`),
 * of a kind that compares with the attribute's value `V`.
 */
export type ComparisonBound<R = never, V = unknown, S = never> =
  | ComparableWith<V, S>
  | ((record: R) => ComparableWith<V, S> | null);

/**
 * The bounds of a `comparison` rule, with its error types as keys. `R` is the record type, `V`
 * the validated attribute's value, and `S` its spec.
 */
export interface ComparisonOptions<R = never, V = unknown, S = never> {
  greaterThan?: ComparisonBound<R, V, S>;
  greaterThanOrEqualTo?: ComparisonBound<R, V, S>;
  lessThan?: ComparisonBound<R, V, S>;
  lessThanOrEqualTo?: ComparisonBound<R, V, S>;
  equalTo?: ComparisonBound<R, V, S>;
  otherThan?: ComparisonBound<R, V, S>;
}

/**
 * What `comparison` takes for an attribute declared as `S` whose value is `V`: its bounds, or
 * nothing for an attribute with no order to compare (a boolean, json or binary one, #828).
 * @unnamed
 */
export type ComparisonRule<R, V, S> = [ComparableWith<V, S>] extends [never]
  ? Refused<"a boolean, json or binary attribute takes no comparison">
  : ComparisonOptions<R, V, S>;

/**
 * A rule an attribute can't take, which no value satisfies: its compile error names `reason`,
 * where `never` would only say the rule isn't `undefined`.
 * @unnamed
 */
export type Refused<Reason extends string> = { readonly [K in Reason]: never };

/** -1, 0 or 1; NaN when the two don't order (NaN, or an invalid Date), so only `otherThan` holds. */
type Order = number;

/** Each bound's error type, and whether the value's order meets it. */
const ORDER_CHECKS = [
  ["greaterThan", (order: Order) => order > 0],
  ["greaterThanOrEqualTo", (order: Order) => order >= 0],
  ["lessThan", (order: Order) => order < 0],
  ["lessThanOrEqualTo", (order: Order) => order <= 0],
  ["equalTo", (order: Order) => order === 0],
  ["otherThan", (order: Order) => order !== 0],
] as const;

/** Where `a` falls against `b`: Dates by their time, numbers and strings as `<` orders them. */
function orderOf(a: Comparable, b: Comparable): Order {
  const left = a instanceof Date ? a.getTime() : a;
  const right = b instanceof Date ? b.getTime() : b;
  if (left < right) return -1;
  if (left > right) return 1;
  return left === right ? 0 : Number.NaN;
}

/** Whether `a` and `b` are the same value: of one kind, and equal as `equalTo` compares them. */
function isSame(a: unknown, b: Comparable): boolean {
  return kindOf(a) === kindOf(b) && orderOf(a as Comparable, b) === 0;
}

/** A bound as its message's `%{count}` shows it: a Date as an ISO string. */
function shown(bound: Comparable): string | number {
  if (!(bound instanceof Date)) return bound;
  return Number.isNaN(bound.getTime()) ? "Invalid Date" : bound.toISOString();
}

/** A function bound's result as `%{count}` shows it: `[FILTERED]` if a filtered attribute holds it. */
function shownFromRecord(bound: Comparable, subject: ValidationSubject): string | number {
  const isFilteredValue = subject.filteredValues().some((value) => isSame(value, bound));
  return isFilteredValue ? FILTERED : shown(bound);
}

/** The kinds of value `comparison` orders. */
const COMPARABLE_KINDS: ReadonlySet<string> = new Set(["number", "string", "Date"]);

/** A value's kind: `Date` for a Date, or its `typeof` (`number`, `boolean`, …). */
function kindOf(value: unknown): string {
  return value instanceof Date ? "Date" : typeof value;
}

/** Throws `TypeError` unless `value` and `bound` are both numbers, strings or Dates. */
function requireComparable(value: unknown, bound: unknown, subject: ValidationSubject): void {
  const [kind, boundKind] = [kindOf(value), kindOf(bound)];
  if (kind === boundKind && COMPARABLE_KINDS.has(kind)) return;
  throw incomparable(subject, withArticle(kind), withArticle(boundKind));
}

/** `Rota: "hours" (a number) can't be compared with a Date`. */
function incomparable(subject: ValidationSubject, value: string, bound: string): TypeError {
  const model = subject.record.constructor.name;
  return new TypeError(
    `${model}: "${subject.attribute}" (${value}) can't be compared with ${bound}`,
  );
}

/**
 * @internal Where a value falls against a bound, throwing `TypeError` for two that can't be
 * compared. A decimal attribute's text compares exactly with a number or decimal text, as a
 * number (#391).
 */
export function orderAgainst(value: unknown, bound: Comparable, subject: ValidationSubject): Order {
  if (!(subject.isDecimal && typeof value === "string")) {
    requireComparable(value, bound, subject);
    return orderOf(value as Comparable, bound);
  }
  const order = bound instanceof Date ? undefined : orderDecimal(value, bound);
  if (order === undefined) {
    const described =
      typeof bound === "string" ? "a string that isn't a decimal" : withArticle(kindOf(bound));
    throw incomparable(subject, "a decimal", described);
  }
  return order;
}

/** @internal A bound as `%{count}` shows it, hiding a function's result that's a filtered value. */
export function shownBound(
  bound: Comparable,
  subject: ValidationSubject,
  fromRecord: boolean,
): string | number {
  return fromRecord ? shownFromRecord(bound, subject) : shown(bound);
}

/** A rule's bound, and whether a function of the record gave it. */
interface GivenBound<T> {
  bound: T;
  fromRecord: boolean;
}

/**
 * @internal A rule's bound as given, or as a function of the record returns it: undefined when
 * there's none, or the function returns null.
 */
export function boundOf<T>(
  given: T | ((record: never) => T | null | undefined) | undefined,
  subject: ValidationSubject,
): GivenBound<T> | undefined {
  const fromRecord = typeof given === "function";
  const bound = fromRecord
    ? (given as (record: object) => T | null | undefined)(subject.record)
    : (given as T | undefined);
  return bound === null || bound === undefined ? undefined : { bound, fromRecord };
}

/**
 * @internal The failures of a value against each bound of `rule`, in `ORDER_CHECKS`' order: `blank` once
 * for a blank value (null, or only whitespace), and none for a bound that's null.
 */
export function comparisonFailures(
  value: unknown,
  rule: ComparisonOptions<unknown>,
  subject: ValidationSubject,
): Failure[] {
  const bounds = ORDER_CHECKS.filter(([type]) => rule[type] !== undefined);
  if (isBlank(value)) return bounds.length === 0 ? [] : [{ type: "blank" }];
  return bounds.flatMap(([type, holds]) => {
    const given = boundOf(rule[type], subject);
    if (given === undefined) return [];
    const { bound, fromRecord } = given;
    return holds(orderAgainst(value, bound, subject))
      ? []
      : [{ type, values: { count: shownBound(bound, subject, fromRecord) } }];
  });
}
