// Reading back the rows a write would return, on MySQL, which has no RETURNING (ADR-0026, #697): by each row's key, the one it gives or the one the database generated, inside the write's transaction.
import type { ReadBack, SqlWriter, Written } from "../sql-writer.ts";
import type { Expr, Insert, JsonRows, Predicate, Returning, Select, Update } from "../tree.ts";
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
  const { table, key, rows, conflict, returning } = insert;
  if (returning === undefined) return undefined;
  const where = givenKeyCondition(insert);
  if (where !== undefined) {
    const read = readOf(writer, { table, returning, where: [where] });
    return () => read;
  }
  // One row's key is the one MySQL says it generated; several rows' keys aren't sure to follow
  // it, so they're returned only when asked for, which is refused (#697).
  const isBulk = rows.kind === "jsonRows" && rows.count > 1;
  if (conflict === undefined && !isBulk) {
    return generatedKeyReadBack(writer, { table, key, returning });
  }
  if (returning.isDefault === true) return undefined;
  const { databaseName } = writer;
  throw conflict === undefined || conflict.kind === "skip"
    ? unreadBulkInsert(databaseName)
    : unreadUpsert(databaseName);
}

/** What finds the rows by the keys `insert` gives them, or undefined when it gives none. */
function givenKeyCondition({ key, columns, rows }: Insert): Predicate | undefined {
  const keyColumn: Expr = { kind: "column", column: key };
  const given = columns.indexOf(key);
  if (given === -1 || rows.kind === "defaultValues") return undefined;
  if (rows.kind === "jsonRows") return givenKeys({ keyColumn, rows, given });
  return { kind: "compare", operator: "=", left: keyColumn, right: rows.values[given]! };
}

/**
 * Whether the key is among the rows' keys, read from the JSON value they're bound in, which the
 * read binds again.
 */
function givenKeys({
  keyColumn,
  rows,
  given,
}: {
  keyColumn: Expr;
  rows: JsonRows;
  given: number;
}): Predicate {
  const storedType = rows.storedTypes[given]!;
  const column = jsonColumn("cell", storedType, `$[${given}]`);
  return {
    kind: "raw",
    parts: [
      keyColumn,
      ` IN (SELECT ${cellValue("cell", storedType)} FROM JSON_TABLE(`,
      rows.json,
      `, '$[*]' COLUMNS (${column})) AS row_keys)`,
    ],
  };
}

/**
 * A row whose key the database generated, read by the insert id its result gives, or not read at
 * all when the key is all it returns.
 */
function generatedKeyReadBack(
  writer: MysqlWriter,
  { table, key, returning }: { table: string; key: string; returning: Returning },
): ReadBack {
  return ({ insertId }) => {
    if (insertId === undefined || insertId === 0) {
      throw new TypeError(
        `${writer.databaseName} generated no key for the row inserted into ${table}, so it can't be read back: ` +
          `give the row its ${key}, or make ${key} AUTO_INCREMENT`,
      );
    }
    if (returning.kind === "columns" && returning.columns.every((column) => column === key)) {
      return { rows: [{ [key]: insertId }] };
    }
    const where: Predicate[] = [
      {
        kind: "compare",
        operator: "=",
        left: { kind: "column", column: key },
        right: { kind: "param", value: insertId },
      },
    ];
    return readOf(writer, { table, returning, where });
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
            value: { kind: "column", column: target.key },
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
