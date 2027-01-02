// Reads a MySQL or MariaDB column as an attribute: its type from information_schema, its nullability, and its literal default, or a string one MySQL keeps as an expression.
import {
  attributeName,
  castDefault,
  isCastDefaultType,
  underscore,
  withDigits,
  withGeneratedEnum,
  type Converted,
  type Default,
  type Spec,
} from "@forestfuture/arbor/cli";
import type { Column } from "./catalog.ts";
import { expressionText, literalText, literalTexts } from "./literals.ts";

type AttributeType = Spec["type"];

/** Each type an attribute holds, by its name in information_schema. */
const attributeTypes: Readonly<Record<string, AttributeType>> = {
  tinyint: "integer",
  smallint: "integer",
  mediumint: "integer",
  int: "integer",
  integer: "integer",
  bigint: "integer",
  year: "integer",
  float: "real",
  double: "real",
  decimal: "decimal",
  numeric: "decimal",
  date: "date",
  time: "time",
  datetime: "datetime",
  timestamp: "datetime",
  json: "json",
  char: "string",
  varchar: "string",
  tinytext: "string",
  text: "string",
  mediumtext: "string",
  longtext: "string",
  // An ENUM's names are text.
  enum: "string",
  binary: "binary",
  varbinary: "binary",
  tinyblob: "binary",
  blob: "binary",
  mediumblob: "binary",
  longblob: "binary",
};

/** A column's attribute type, and a note when it's a string for want of a better one. */
function typeOf(column: Column, where: string): { type: AttributeType; note?: string } {
  // MySQL dropped display widths but TINYINT(1)'s, so a boolean is still told apart.
  if (/^tinyint\(1\)/i.test(column.columnType)) return { type: "boolean" };
  if (column.checkedJson) return { type: "json" };
  const type = attributeTypes[column.dataType];
  if (type !== undefined) return { type };
  return {
    type: "string",
    note: `${where}: is ${column.columnType}, so it's read as a string; override it in its Model if it holds another type`,
  };
}

/**
 * A default's literal text, or undefined for an expression (`CURRENT_TIMESTAMP(6)`, `curdate()`)
 * or none; a string written as an expression, as a LONGTEXT column's, is its text (#679). MySQL
 * writes a literal as its text and marks an expression; MariaDB quotes a string and writes an
 * expression bare, and writes no default as `NULL`.
 */
function literalOf(column: Column, mariadb: boolean): string | undefined {
  const value = column.defaultValue;
  if (value === null) return undefined;
  if (!mariadb) return /DEFAULT_GENERATED/i.test(column.extra) ? expressionText(value) : value;
  if (value.startsWith("'")) return literalText(value);
  return /^-?\d+(\.\d+)?(e[-+]?\d+)?$/i.test(value) ? value : undefined;
}

/** A number, when JavaScript holds it exactly. */
function numberDefault(text: string, type: AttributeType): Default | undefined {
  if (!/^-?\d+(\.\d+)?(e[-+]?\d+)?$/i.test(text)) return undefined;
  const number = Number(text);
  return type === "integer" && !Number.isSafeInteger(number) ? undefined : { literal: number };
}

/** A DATETIME's text, which holds UTC with no zone, as the instant it is: `2026-01-02T03:04:05Z`. */
function datetimeDefault(text: string): Default | undefined {
  const iso = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?$/.test(text)
    ? `${text.replace(" ", "T")}Z`
    : text;
  const time = Date.parse(iso);
  return Number.isNaN(time) ? undefined : { date: new Date(time).toISOString() };
}

/** JSON's value, when it parses. */
function jsonDefault(text: string): Default | undefined {
  try {
    return { literal: JSON.parse(text) as unknown };
  } catch {
    return undefined;
  }
}

/** A literal's text as a value of the attribute's type; undefined when it can't be one. */
function defaultOf(text: string, { type, precision, scale }: Spec): Default | undefined {
  if (type === "boolean") return /^[01]$/.test(text) ? { literal: text === "1" } : undefined;
  if (type === "integer" || type === "real") return numberDefault(text, type);
  // A decimal's is rounded to the column's scale, as an assigned value is (#398).
  if (isCastDefaultType(type)) return castDefault(type, text, { precision, scale });
  if (type === "datetime") return datetimeDefault(text);
  if (type === "json") return jsonDefault(text);
  // A spec has no literal for bytes, so a binary column's default stays with the server.
  return type === "string" ? { literal: text } : undefined;
}

/** An ENUM's names, in their order, or else the list a CHECK restricts the column to. */
function restrictedTo(column: Column): string[] | undefined {
  return column.dataType === "enum" ? literalTexts(column.columnType) : column.restrictedTo;
}

/** A column's spec: nullability, a mapped column name, and its default or a key made in code. */
function specOf(column: Column, type: AttributeType, mariadb: boolean): Spec {
  const spec: Spec = withDigits({ type }, column.precision, column.scale);
  if (column.notNull || column.keyPosition !== null) spec.null = false;
  if (underscore(attributeName(column.name)) !== column.name) spec.column = column.name;
  const text = literalOf(column, mariadb);
  const defaultValue = text === undefined ? undefined : defaultOf(text, spec);
  // A key's own literal default wins; any other string key is made in code (ADR-0013).
  if (defaultValue !== undefined) spec.default = defaultValue;
  else if (column.keyPosition !== null && type === "string") spec.generateId = true;
  return withGeneratedEnum(spec, restrictedTo(column));
}

/** Reads columns as attributes, on MySQL or (`mariadb`) MariaDB, which writes defaults its own way. */
export function converter(mariadb: boolean): (column: Column) => Converted {
  return (column) => {
    const { type, note } = typeOf(column, `${column.table}.${column.name}`);
    const attribute = attributeName(column.name);
    const spec = specOf(column, type, mariadb);
    return note === undefined ? { ok: true, attribute, spec } : { ok: true, attribute, spec, note };
  };
}

/**
 * A key column's type, as a column that references it declares it: `BIGINT`, `CHAR(36)`,
 * `INT UNSIGNED`, with the key's collation where it isn't the one a column of a new utf8mb4 table gets
 * (`VARCHAR(64) COLLATE utf8mb4_bin`), since a foreign key needs the two to compare alike.
 */
export function keyTypeOf(column: Column): string {
  // MariaDB writes an integer's display width (`bigint(20)`), which MySQL has dropped.
  const type = column.columnType.replace(/^(\w*int)\(\d+\)/i, "$1").toUpperCase();
  return column.collation === null ? type : `${type} COLLATE ${column.collation}`;
}
