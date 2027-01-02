// Reading back the rows a write would return, on MySQL, which has no RETURNING (ADR-0026, #697): by each row's key, the one it gives or the one the database generated, inside the write's transaction.
import type { ReadBack, SqlWriter, Written } from "../sql-writer.ts";
import {
  type Expr,
  type Insert,
  type JsonRows,
  keyOf,
  type Predicate,
  type Returning,
  type Select,
  type Update,
} from "../tree.ts";
import { cellValue, jsonColumn } from "./json-table.ts";
import type { MysqlWriter } from "./mysql-writer.ts";

/** The read of `returning` from `table`'s rows that `where` keeps. */
function readOf(
  writer: SqlWriter,
  { table, returning, where }: { table: string; returning: Returning; where: readonly Predicate[] },
): Written {
  const columns: Select["columns"] =
    returning.kind === "row"
      ? [{ value: { kind: "allColumns" } }]
      : returning.columns.map((column) => ({ value: { kind: "column", column } }));
  return writer.write({
    kind: "select",
    distinct: false,
    columns,
    from: table,
    joins: [],
    where,
    order: [],
  });
}

/** How `insert`'s rows are read back, or undefined when it returns none. */
export function insertReadBack(writer: MysqlWriter, insert: Insert): ReadBack | undefined {
  const { table, keys, columns, rows, conflict, returning } = insert;
  if (returning === undefined) return undefined;
  const missing = keys.filter((key) => rows.kind === "defaultValues" || !columns.includes(key));
  const given = givenKeyConditions(insert);
  if (missing.length === 0) {
    const read = readOf(writer, { table, returning, where: given });
    return () => read;
  }
  // One row's key is the one MySQL says it generated; several rows' keys aren't sure to follow
  // it, so they're returned only when asked for, which is refused (#697).
  const isBulk = rows.kind === "jsonRows" && rows.count > 1;
  if (conflict === undefined && !isBulk) {
    return generatedKeyReadBack(writer, { table, returning, missing, given });
  }
  if (returning.isDefault === true) return undefined;
  const { databaseName } = writer;
  throw conflict === undefined || conflict.kind === "skip"
    ? unreadBulkInsert(databaseName)
    : unreadUpsert(databaseName);
}

/** What finds the rows by the key columns `insert` gives: none when it gives none of them. */
function givenKeyConditions({ keys, columns, rows }: Insert): Predicate[] {
  const given = keys.filter((key) => columns.includes(key));
  if (given.length === 0 || rows.kind === "defaultValues") return [];
  const places = given.map((key) => columns.indexOf(key));
  if (rows.kind === "jsonRows") return [keysInRows(given, rows, places)];
  return given.map((column, index) => ({
    kind: "compare",
    operator: "=",
    left: { kind: "column", column },
    right: rows.values[places[index]!]!,
  }));
}

/**
 * Whether a row's `keys` are one of the rows' keys, at `places` in each, read from the JSON value
 * they're bound in, which the read binds again.
 */
function keysInRows(keys: readonly string[], rows: JsonRows, places: readonly number[]): Predicate {
  const types = places.map((place) => rows.storedTypes[place]!);
  const cells = types.map((type, index) => cellValue(`cell${index}`, type)).join(", ");
  const columns = types
    .map((type, index) => jsonColumn(`cell${index}`, type, `$[${places[index]}]`))
    .join(", ");
  const names = keys.flatMap((column, index): (string | Expr)[] => [
    index === 0 ? "(" : ", ",
    { kind: "column", column },
  ]);
  return {
    kind: "raw",
    parts: [
      ...names,
      `) IN (SELECT ${cells} FROM JSON_TABLE(`,
      rows.json,
      `, '$[*]' COLUMNS (${columns})) AS row_keys)`,
    ],
  };
}

/**
 * A row whose key the database generated, read by the insert id its result gives and what it was
 * `given` of a composite key (#650), or not read at all when the generated column is all it
 * returns. A database generates one column at most, so more than one `missing` can't be read back.
 */
function generatedKeyReadBack(
  writer: MysqlWriter,
  {
    table,
    returning,
    missing,
    given,
  }: {
    table: string;
    returning: Returning;
    missing: readonly string[];
    given: readonly Predicate[];
  },
): ReadBack {
  return ({ insertId }) => {
    const key = missing[0]!;
    if (insertId === undefined || insertId === 0 || missing.length > 1) {
      const names = missing.join(" and ");
      throw new TypeError(
        `${writer.databaseName} generated no key for the row inserted into ${table}, so it can't be read back: ` +
          `give the row its ${names}, or make ${missing.length > 1 ? "one of them" : key} AUTO_INCREMENT`,
      );
    }
    if (returning.kind === "columns" && returning.columns.every((column) => column === key)) {
      return { rows: [{ [key]: insertId }] };
    }
    const generated: Predicate = {
      kind: "compare",
      operator: "=",
      left: { kind: "column", column: key },
      right: { kind: "param", value: insertId },
    };
    return readOf(writer, { table, returning, where: [...given, generated] });
  };
}

/** How `update`'s rows are read back: by the conditions it found them by. */
export function updateReadBack(writer: SqlWriter, update: Update): ReadBack | undefined {
  const { table, target, returning } = update;
  if (returning === undefined) return undefined;
  const where: Predicate[] =
    target.kind === "matching"
      ? [...target.conditions]
      : [
          {
            kind: "in",
            value: keyOf(target.keys),
            subquery: { kind: "limited", select: target.select },
          },
        ];
  const read = readOf(writer, { table, returning, where });
  return () => read;
}

const unreadBulkInsert = (databaseName: string) =>
  new TypeError(
    `${databaseName} can't return the rows of a bulk insert whose keys the database generates: ` +
      "its AUTO_INCREMENT keys aren't sure to be consecutive, and a skipped duplicate has none. " +
      "Give each row its key, or leave returning out",
  );

const unreadUpsert = (databaseName: string) =>
  new TypeError(
    `${databaseName} can't return the rows of an upsert whose rows don't give their primary ` +
      "key: give each row its key, or leave returning out",
  );
