// Refuses a bare date beside an attribute's column or incoming value (#531) in a fragment, when it's bound in another form than the attribute stores (#149, #915).
import { castValue, uncastable, zonelessDateTime } from "./conversion.ts";
import { columnOf } from "./metadata.ts";
import type { EpochStorage } from "./epoch-storage.ts";
import type { ModelClass } from "./model.ts";
import { schemaDatetimeStorage } from "./schema-datetime-storage.ts";
import { ColumnReference, IncomingReference, type SafeSql } from "./sql.ts";

/**
 * A fragment's value that reads an attribute's value in a row, as the attribute stores it: its
 * column (the row read or clashing), or its incoming value (the row an upsert writes, #531).
 */
type RowValueReference = ColumnReference | IncomingReference;

function isRowValueReference(value: unknown): value is RowValueReference {
  return value instanceof ColumnReference || value instanceof IncomingReference;
}

/** A comparison operator, alone between two interpolations. */
const comparison = /^\s*(?:=|==|<>|!=|<=|>=|<|>)\s*$/;
/** `BETWEEN` or `NOT BETWEEN`, alone before the first bound. */
const betweenLower = /^\s*(?:NOT\s+)?BETWEEN\s*$/i;
/** `AND`, alone between the two bounds. */
const betweenUpper = /^\s*AND\s*$/i;

/** What a bare value is, when it's date text a datetime column wouldn't hold as it is. */
function bareDatetimeKind(value: unknown): "Date" | "string" | undefined {
  if (value instanceof Date) return "Date";
  if (typeof value !== "string") return undefined;
  // Zone-less text is SQLite's own form, the likeliest to be passed by accident.
  const dateText =
    castValue({ type: "datetime" }, value) !== uncastable || zonelessDateTime.test(value);
  return dateText ? "string" : undefined;
}

/** The column or incoming value a value at `index` follows, with only a comparison or `BETWEEN` between them. */
function referenceBefore(fragment: SafeSql, index: number): RowValueReference | undefined {
  const { strings, values } = fragment;
  const between = strings[index] ?? "";
  const before = values[index - 1];
  if (isRowValueReference(before) && (comparison.test(between) || betweenLower.test(between))) {
    return before;
  }
  // The upper bound: `column BETWEEN lower AND value`.
  const column = values[index - 2];
  const isUpper = betweenUpper.test(between) && betweenLower.test(strings[index - 1] ?? "");
  return isUpper && isRowValueReference(column) ? column : undefined;
}

/** The column or incoming value a value at `index` precedes: after a comparison, or the bounds of `BETWEEN`. */
function referenceAfter(fragment: SafeSql, index: number): RowValueReference | undefined {
  const { strings, values } = fragment;
  const between = strings[index + 1] ?? "";
  const after = values[index + 1];
  if (isRowValueReference(after) && (comparison.test(between) || betweenLower.test(between))) {
    return after;
  }
  // The upper bound: `value BETWEEN lower AND column`.
  const upper = values[index + 2];
  const isUpper = betweenLower.test(between) && betweenUpper.test(strings[index + 2] ?? "");
  return isUpper && isRowValueReference(upper) ? upper : undefined;
}

/** A form a datetime is held in, as a message names it. */
const formName = (storage: EpochStorage | undefined) => storage ?? "ISO text";

/** What an attribute holds, as a message names it: a datetime's form, or another type. */
function heldAs({ type, storage }: { type: string; storage?: EpochStorage | undefined }): string {
  if (type === "datetime") return `which is stored as ${formName(storage)}`;
  return `which is ${/^[aeiou]/.test(type) ? "an" : "a"} ${type} attribute`;
}

/**
 * Throws `TypeError` when a fragment puts a bare date directly beside the column of an attribute
 * stored in another form than the date is bound in, which never compares with it (#149): a
 * `Date` is bound as the schema's `datetimeStorage` (#915) or else ISO text, and date text as
 * it is. Only the text between interpolations is read, never a value.
 */
export function refuseBareDates(model: ModelClass, fragment: SafeSql): void {
  const dateStorage = schemaDatetimeStorage(model);
  fragment.values.forEach((value, index) => {
    const kind = bareDatetimeKind(value);
    if (kind === undefined) return;
    const reference = referenceBefore(fragment, index) ?? referenceAfter(fragment, index);
    if (reference === undefined) return;
    const held = columnOf(model, reference.attribute);
    const bound = kind === "Date" ? dateStorage : undefined;
    // ISO text beside a column that isn't a datetime compares as it did; a Unix time never does.
    if (held.storage === bound && (bound === undefined || held.type === "datetime")) return;
    throw new TypeError(
      `${model.name}: a ${kind} beside "${reference.attribute}", ${heldAs(held)}, ` +
        `is bound as ${formName(bound)}. Use column("${reference.attribute}").value(…) for it.`,
    );
  });
}
