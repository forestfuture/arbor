// The `numericality` validator: a number, or a decimal attribute's text, against its options (#395).
import {
  boundOf,
  type Comparable,
  comparisonFailures,
  type ComparisonOptions,
  type DeclaredBound,
  orderAgainst,
  shownBound,
} from "./comparison-validation.ts";
import { Comparison, comparisonParts } from "./comparisons.ts";
import type { Failure } from "./errors-collection.ts";
import type { ValidationSubject } from "./validations.ts";

/**
 * What a function's `numericality` bound returns for an attribute whose value is `V` (#804): a
 * number, and a decimal's text too unless the value is a number.
 * @unnamed
 */
type NumericalityLimit<V> = [V] extends [number] ? number : number | string;

/**
 * A `numericality` bound: a number, or a function of the record (`(order) => order.limit`) that
 * returns one, or a decimal's text for an attribute that isn't a number, or null to skip the bound.
 * @unnamed
 */
type NumericalityBound<R, V> = number | ((record: R) => NumericalityLimit<V> | null);

/**
 * The options of a `numericality` rule. `R` is the record type a function bound takes, and `V`
 * the validated attribute's value.
 */
export interface NumericalityOptions<R = never, V = unknown> {
  onlyInteger?: boolean;
  greaterThan?: NumericalityBound<R, V>;
  greaterThanOrEqualTo?: NumericalityBound<R, V>;
  lessThan?: NumericalityBound<R, V>;
  lessThanOrEqualTo?: NumericalityBound<R, V>;
  equalTo?: NumericalityBound<R, V>;
  otherThan?: NumericalityBound<R, V>;
  /**
   * A range the value must be in, made by `between`: `between(1, 10)` includes both ends, and
   * `{ excludeEnd: true }` leaves out the end. Or a function of the record that returns one, or
   * null to skip it.
   */
  in?: Comparison<number> | ((record: R) => Comparison<NumericalityLimit<V>> | null);
  /** The value's whole part is odd: 3.5 is odd. */
  odd?: boolean;
  /** The value's whole part is even: 4.5 is even. */
  even?: boolean;
}

/**
 * What `numericality` takes for an attribute declared as `S`: its options, or `true`, for an
 * integer, real or decimal attribute, or one whose spec doesn't decide; nothing for any other,
 * whose value is never a number (#828).
 * @unnamed
 */
export type NumericalityRule<R, V, S> =
  unknown extends DeclaredBound<S>
    ? boolean | NumericalityOptions<R, V>
    : [number] extends [DeclaredBound<S>]
      ? boolean | NumericalityOptions<R, V>
      : never;

/**
 * Whether the whole part of a number, or of a decimal's text, is odd or even: undefined for one
 * that has none (`±Infinity`), which is neither.
 */
function parityOf(value: number | string): "odd" | "even" | undefined {
  if (typeof value === "string") {
    const whole = value.split(".")[0]!;
    return Number(whole.at(-1)) % 2 === 1 ? "odd" : "even";
  }
  if (!Number.isFinite(value)) return undefined;
  return Math.trunc(value) % 2 === 0 ? "even" : "odd";
}

/** `odd`'s and `even`'s failures, for a value whose whole part isn't what they ask for. */
function parityFailures(
  value: number | string,
  { odd, even }: NumericalityOptions<never>,
): Failure[] {
  if (!odd && !even) return [];
  const parity = parityOf(value);
  const failures: Failure[] = [];
  if (odd && parity !== "odd") failures.push({ type: "odd" });
  if (even && parity !== "even") failures.push({ type: "even" });
  return failures;
}

/** A range's ends, and whether it leaves out its end. */
interface Range {
  start: Comparable;
  end: Comparable;
  excludesEnd: boolean;
}

/** The ends of `in`'s range, throwing `TypeError` for anything `between` didn't make. */
function rangeOf(given: unknown, subject: ValidationSubject): Range {
  const parts = given instanceof Comparison ? given[comparisonParts] : undefined;
  if (parts?.operator !== "between" && parts?.operator !== "betweenExcludingEnd") {
    const model = subject.record.constructor.name;
    throw new TypeError(
      `${model}: numericality's "in" on "${subject.attribute}" takes between(start, end)`,
    );
  }
  const [start, end] = parts.values as Comparable[];
  return { start: start!, end: end!, excludesEnd: parts.operator === "betweenExcludingEnd" };
}

/**
 * Whether `value` falls in `range`, each end compared as `comparison` compares a bound: both
 * always, so an end of another kind throws whatever the value.
 */
function isInRange(value: unknown, range: Range, subject: ValidationSubject): boolean {
  const fromStart = orderAgainst(value, range.start, subject);
  const fromEnd = orderAgainst(value, range.end, subject);
  const beforeEnd = range.excludesEnd ? fromEnd < 0 : fromEnd <= 0;
  return fromStart >= 0 && beforeEnd;
}

/** `in`'s failure, its range shown as `1..10`, or `1...10` without its end. */
function rangeFailures(
  value: unknown,
  given: NumericalityOptions<never>["in"],
  subject: ValidationSubject,
): Failure[] {
  const range = boundOf(given, subject);
  if (range === undefined) return [];
  const ends = rangeOf(range.bound, subject);
  if (isInRange(value, ends, subject)) return [];
  const [start, end] = [ends.start, ends.end].map((bound) =>
    shownBound(bound, subject, range.fromRecord),
  );
  const count = `${start}${ends.excludesEnd ? "..." : ".."}${end}`;
  return [{ type: "in", values: { count } }];
}

/**
 * Whether `value` is a number `numericality` accepts, and whole: a number, or a decimal
 * attribute's text (#391); any other value, a numeric string included, is undefined.
 */
function wholenessOf(value: unknown, { isDecimal }: ValidationSubject): boolean | undefined {
  if (isDecimal && typeof value === "string") return !value.includes(".");
  if (typeof value !== "number" || Number.isNaN(value)) return undefined;
  return Number.isInteger(value);
}

/**
 * @internal The failures of a value against a `numericality` rule: only numbers pass, and a
 * decimal's text, whose bounds compare as `comparison`'s do.
 */
export function numericalityFailures(
  value: unknown,
  rule: true | NumericalityOptions<never>,
  subject: ValidationSubject,
): Failure[] {
  const isWhole = wholenessOf(value, subject);
  if (isWhole === undefined) return [{ type: "notANumber" }];
  const options = rule === true ? {} : rule;
  if (options.onlyInteger && !isWhole) return [{ type: "notAnInteger" }];
  return [
    ...comparisonFailures(value, options as ComparisonOptions<unknown>, subject),
    ...rangeFailures(value, options.in, subject),
    ...parityFailures(value as number | string, options),
  ];
}
