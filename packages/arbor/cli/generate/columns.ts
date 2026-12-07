// Parses a generator's `name:type` column arguments.
import { pluralize } from "../../src/inflections.ts";
import { digitsProblem, type DecimalDigits } from "../../src/decimal-values.ts";
import { castDefault, type CastDefaultType } from "../schema/cast-default.ts";
import { camelize, underscore } from "../../src/naming.ts";

export type ColumnType =
  | "string"
  | "integer"
  | "real"
  | "decimal"
  | "boolean"
  | "datetime"
  | "date"
  | "time"
  | "json"
  | "binary"
  | "references";

/** One column as the generators' syntax gives it: `email:string!:unique`, `user:references`. */
export interface ColumnArg {
  /** The column's name, in snake_case (`user_id` for `user:references`). */
  name: string;
  type: ColumnType;
  notNull: boolean;
  index: "none" | "index" | "unique";
  /** A literal default, from `=value`. */
  default?: string | number | boolean;
  /** A decimal's digits in all and after the point, from `decimal{10,2}` (#398). */
  precision?: number;
  scale?: number;
  /** For `references`: the table it points at, and the `belongsTo` it suggests. */
  references?: string;
  association?: string;
  /** For `references`: what deleting the row it points at does. `arbor g`'s syntax gives none. */
  onDelete?: "cascade" | "set null" | "set default" | "restrict" | "no action";
  /**
   * For `references` to a table the local database doesn't have yet, such as one the same run
   * creates: the kind of key it has, which gives the reference its type. `arbor g`'s syntax gives
   * none, so such a reference's type is a guess.
   */
  referencedKey?: "text" | "integer";
  /**
   * For `string`: compared with regard to case even where the database's default collation
   * ignores it, as on MySQL and MariaDB. `arbor g`'s syntax gives none.
   */
  caseSensitive?: boolean;
  /**
   * For `string` with no index: holds text of any length, where a string that could be indexed
   * has one (`LONGTEXT` on MySQL and MariaDB, not `VARCHAR(255)`): `arbor g`'s `text` (#679).
   */
  unlimited?: boolean;
}

/** A type the syntax names: a column type, or `text`, a string of any length (#679). */
type TypeName = ColumnType | "text";

const types: readonly TypeName[] = [
  "string",
  "text",
  "integer",
  "real",
  "decimal",
  "boolean",
  "datetime",
  "date",
  "time",
  "json",
  "binary",
  "references",
];

/** Whether a type is one the syntax names. */
const isTypeName = (name: string): name is TypeName => (types as readonly string[]).includes(name);

/** The types, as a message lists them: `string, text, … or references`. */
const typeList = `${types.slice(0, -1).join(", ")} or ${types.at(-1)}`;

// name[:type][!][=default][:unique|:index]…, where a missing type is string (`slug:index`),
// and a default runs to the index modifiers, so it may hold a `:` (`starts:string=09:00`).
const syntax =
  /^([A-Za-z_]\w*)(?::(?!(?:unique|index)\b)(\w+)(?:\{(\d+)(?:,(\d+))?\})?)?(!)?(?:=(.*?))?((?::(?:unique|index))*)$/;

type Literal = string | number | boolean;

type Parsed = { ok: true; value: Literal } | { ok: false; error: string };

/** A decimal's, a date's or a time's default, in its one form (`1.50` → `"1.5"`, #391). */
const castParser =
  (type: CastDefaultType) =>
  (value: string, digits: DecimalDigits): Parsed => {
    const cast = castDefault(type, value, digits);
    if (cast !== undefined) return { ok: true, value: cast.literal };
    return { ok: false, error: defaultRefusal(type, value, digits) };
  };

/**
 * Why a default can't be cast: past a decimal's precision, when it's a decimal at its scale
 * without the precision; else that it isn't one (rounding can carry it past a double, too).
 */
function defaultRefusal(type: CastDefaultType, value: string, digits: DecimalDigits): string {
  const scaled = { ...digits, precision: undefined, scale: digits.scale ?? 0 };
  if (digits.precision === undefined || castDefault(type, value, scaled) === undefined) {
    return `${value} isn't a ${type}`;
  }
  const size = [digits.precision, digits.scale].filter((digit) => digit !== undefined).join(",");
  return `${value} has more digits before the point than decimal{${size}} holds`;
}

/** How each type that can have a default reads a `=value` as its literal. */
const defaultParsers: Partial<
  Record<ColumnType, (value: string, digits: DecimalDigits) => Parsed>
> = {
  string: (value) => ({ ok: true, value }),
  boolean: (value) =>
    value === "true" || value === "false"
      ? { ok: true, value: value === "true" }
      : { ok: false, error: `${value} isn't true or false` },
  integer: (value) =>
    /^-?\d+$/.test(value) && Number.isSafeInteger(Number(value))
      ? { ok: true, value: Number(value) }
      : { ok: false, error: `${value} isn't an integer` },
  real: (value) =>
    /^-?\d+(\.\d+)?$/.test(value)
      ? { ok: true, value: Number(value) }
      : { ok: false, error: `${value} isn't a number` },
  decimal: castParser("decimal"),
  date: castParser("date"),
  time: castParser("time"),
};

/** A column's type and its digits, and whether it holds text of any length. */
type Shape = Pick<ColumnArg, "type" | "unlimited"> & DecimalDigits;

/** The column a type name gives: `text` is a string of any length (#679). */
function shapeOf(name: TypeName): Shape {
  return name === "text" ? { type: "string", unlimited: true } : { type: name };
}

/** The types that can have a default, as a message lists them: `string, text, … and time`. */
const defaultTypes = types.filter((type) => defaultParsers[shapeOf(type).type] !== undefined);
const defaultTypeList = `${defaultTypes.slice(0, -1).join(", ")} and ${defaultTypes.at(-1)}`;

/** A `=value` default as its type's literal, or why it can't be one. */
function defaultOf(type: ColumnType, value: string, digits: DecimalDigits): Parsed {
  const parse = defaultParsers[type];
  return parse === undefined
    ? { ok: false, error: `only ${defaultTypeList} columns can have a default here` }
    : parse(value, digits);
}

/** A column's `{precision,scale}`, which only a decimal takes, or why it can't have them (#398). */
function digitsOf(type: ColumnType, precision?: string, scale?: string): DecimalDigits | string {
  if (precision === undefined) return {};
  if (type !== "decimal") return "only a decimal takes a precision and scale, as decimal{10,2}";
  const digits = {
    precision: Number(precision),
    ...(scale !== undefined && { scale: Number(scale) }),
  };
  const problem = digitsProblem(digits);
  return problem === undefined ? digits : `it has ${problem}`;
}

/**
 * A column's shape, with the digits it's given, or why it can't have them or the index it asks
 * for: MySQL indexes only text of a set length, so a text column can't have one (#679).
 */
function checkedShape(
  name: TypeName,
  index: ColumnArg["index"],
  precision?: string,
  scale?: string,
): Shape | string {
  const shape = shapeOf(name);
  if (shape.unlimited === true && index !== "none") {
    return "a text column can't have an index, as MySQL can't index one; use string";
  }
  const digits = digitsOf(shape.type, precision, scale);
  return typeof digits === "string" ? digits : { ...shape, ...digits };
}

/** The index `:unique` or `:index` asks for. */
function indexOf(modifiers: string): ColumnArg["index"] {
  if (modifiers.includes("unique")) return "unique";
  return modifiers.includes("index") ? "index" : "none";
}

/** A `references` column: `user` is `user_id`, indexed, pointing at `users`. */
function referenceColumn(name: string, index: ColumnArg["index"]): ColumnArg {
  return {
    name: `${name}_id`,
    type: "references",
    notNull: true,
    index: index === "none" ? "index" : index,
    references: pluralize(name),
    association: camelize(name),
  };
}

/** One column argument, or why it can't be read. */
function parseColumn(arg: string): ColumnArg | string {
  const match = syntax.exec(arg);
  if (match === null) {
    return `${arg}: write a column as name:type, with ! for NOT NULL, =value for a default, and :unique or :index`;
  }
  const [, given, typeName = "string", precision, scale, bang, value, indexes = ""] = match;
  if (!isTypeName(typeName)) return `${arg}: ${typeName} isn't a type; use ${typeList}`;
  const name = underscore(given!);
  const index = indexOf(indexes);
  const shape = checkedShape(typeName, index, precision, scale);
  if (typeof shape === "string") return `${arg}: ${shape}`;
  if (shape.type === "references") return referenceColumn(name, index);
  const column: ColumnArg = { name, notNull: bang !== undefined, index, ...shape };
  if (value === undefined) return column;
  const digits = { precision: shape.precision, scale: shape.scale };
  const literal = defaultOf(shape.type, value, digits);
  return literal.ok ? { ...column, default: literal.value } : `${arg}: ${literal.error}`;
}

/** The columns given to a generator, or every one that can't be read. */
export function parseColumns(
  args: readonly string[],
): { ok: true; columns: ColumnArg[] } | { ok: false; errors: string[] } {
  const parsed = args.map(parseColumn);
  const errors = parsed.filter((each): each is string => typeof each === "string");
  return errors.length > 0 ? { ok: false, errors } : { ok: true, columns: parsed as ColumnArg[] };
}
