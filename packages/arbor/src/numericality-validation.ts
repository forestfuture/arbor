// The `numericality` validator: a number, or a decimal attribute's text, against its options (#395).
import { comparisonFailures, type ComparisonOptions } from "./comparison-validation.ts";
import type { Failure } from "./errors-collection.ts";
import type { ValidationSubject } from "./validations.ts";

export interface NumericalityOptions {
  onlyInteger?: boolean;
  greaterThan?: number;
  greaterThanOrEqualTo?: number;
  lessThan?: number;
  lessThanOrEqualTo?: number;
  equalTo?: number;
  otherThan?: number;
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
  rule: true | NumericalityOptions,
  subject: ValidationSubject,
): Failure[] {
  const isWhole = wholenessOf(value, subject);
  if (isWhole === undefined) return [{ type: "notANumber" }];
  const options = rule === true ? {} : rule;
  if (options.onlyInteger && !isWhole) return [{ type: "notAnInteger" }];
  return comparisonFailures(value, options as ComparisonOptions<unknown>, subject);
}
