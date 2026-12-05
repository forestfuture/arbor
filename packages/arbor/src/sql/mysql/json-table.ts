// MySQL's JSON_TABLE, which reads a bulk insert's rows and a list's cells from one bound JSON value (#697): each into a column of the type its attribute's column holds it as.
import { hexOf } from "../../binary-values.ts";
import { realInJson, type RealsInJson } from "../../reals-in-json.ts";
import { datetimeText, type DatetimeText } from "../../datetime-text.ts";
import type { AttributeType } from "../../metadata.ts";
import type { ValueList } from "../tree.ts";

/**
 * The column each stored type is read into. Text is read as JSON, and unquoted (`cellValue`), so
 * it compares in the collation of the column it meets, as a literal would. Decimals travel as
 * JSON strings, and reals as their text where `realsInJson` is `text`, as `MysqlWriter`'s is, so
 * none loses a digit: MySQL's JSON parser rounds a double before 9.5 (#775), where its
 * conversion from text doesn't. Bytes travel as hex text, read with `UNHEX()`; datetimes as
 * zoneless UTC text; JSON as its text, which a JSON column parses and a text column keeps as
 * written.
 */
const columnTypes: Record<AttributeType, string> = {
  string: "JSON",
  uuid: "JSON",
  integer: "BIGINT",
  real: "DOUBLE",
  decimal: "DECIMAL(65, 30)",
  boolean: "BIGINT",
  datetime: "DATETIME(6)",
  date: "DATE",
  time: "TIME(6)",
  json: "LONGTEXT",
  binary: "LONGTEXT",
};

/**
 * One JSON_TABLE column: `name`, of `storedType`'s column type, read from `path`. A cell its type
 * can't hold fails the statement, where JSON_TABLE would read NULL in its place.
 */
export const jsonColumn = (name: string, storedType: AttributeType, path: string) =>
  `${name} ${columnTypes[storedType]} PATH '${path}' ERROR ON ERROR`;

/**
 * A list's JSON_TABLE column: as `jsonColumn`, but JSON read as JSON, to compare with a JSON
 * column, unless the database compares JSON as its text.
 */
export const listColumn = (
  name: string,
  storedType: AttributeType,
  { path, isJsonText }: { path: string; isJsonText: boolean },
) =>
  storedType === "json" && !isJsonText
    ? `${name} JSON PATH '${path}' ERROR ON ERROR`
    : jsonColumn(name, storedType, path);

/**
 * A JSON_TABLE column's value as its row holds it: bytes from their hex text, and text unquoted.
 * A JSON_TABLE column has the connection's collation, which a table's column may not share, and
 * MySQL refuses to compare two columns of different collations; unquoted, the text gives way to
 * the column's, as a literal does.
 */
export function cellValue(column: string, storedType: AttributeType): string {
  if (storedType === "binary") return `UNHEX(${column})`;
  return storedType === "string" || storedType === "uuid" ? `JSON_UNQUOTE(${column})` : column;
}

/** How a `DATETIME` column takes a time: UTC text with no zone, which MySQL refuses in one. */
export const mysqlDatetimeText: DatetimeText = "zonelessUtc";

/** How a writer reads a list's JSON value: whether it compares JSON as its text, and its reals' form. */
interface ListForm {
  isJsonText: boolean;
  realsInJson: RealsInJson;
}

/**
 * A list's cells as its JSON value holds them: bytes as hex, datetimes as zoneless UTC text, reals
 * in their form, and JSON as itself, so its JSON column compares as JSON, or as its text where
 * JSON is compared so.
 */
export function listCells(
  { cells, storedType }: ValueList,
  { isJsonText, realsInJson }: ListForm,
): unknown[] {
  if (storedType === "json" && !isJsonText) {
    return cells.map((cell) => (typeof cell === "string" ? JSON.parse(cell) : cell));
  }
  if (storedType === "binary") {
    return (cells as readonly (Uint8Array | null)[]).map((cell) =>
      cell === null ? null : hexOf(cell),
    );
  }
  if (storedType === "real") return cells.map((cell) => realInJson(cell, realsInJson));
  if (storedType !== "datetime") return [...cells];
  return cells.map((cell) =>
    typeof cell === "string" ? datetimeText(cell, mysqlDatetimeText) : cell,
  );
}
