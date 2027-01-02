// MySQL's SQL (#697): backticks, rows and lists read from JSON with JSON_TABLE, ON DUPLICATE KEY UPDATE, rows read back where there's no RETURNING (RETURNING for an insert where `isReturning` says MariaDB has it, #698), a limited or joined target as a derived table, and the stale guard left to the driver.
import { type Out, type RowsSource, SqlWriter, type Written } from "../sql-writer.ts";
import type { DatetimeText } from "../../datetime-text.ts";
import type { RealsInJson } from "../../json-cells.ts";
import type { AttributeType } from "../../metadata.ts";
import {
  keyOf,
  type AsText,
  type CompareRows,
  type ExactText,
  type Expr,
  type GuardedWrite,
  type InList,
  type Insert,
  type JsonRows,
  type Limited,
  type LinkedKey,
  type Ordered,
  type Picked,
  type PlaceInList,
  type Select,
  type SqlTree,
  type StoredColumn,
  type UpsertSet,
} from "../tree.ts";
import { cellValue, jsonColumn, listCells, listColumn } from "./json-table.ts";
import { incomingRow, writeMysqlInsert } from "./mysql-insert.ts";
import { insertReadBack, updateReadBack } from "./read-back.ts";

/** A subquery's rows from a derived table, which MySQL reads in full first. */
const derived = (written: string) => `SELECT * FROM (${written}) AS chosen`;

/** The most rows a `LIMIT` can take: an offset alone is written after it. */
const allRows = "18446744073709551615";

/** Whether `column` holds a number of any stored type. */
const isNumber = ({ storedType }: StoredColumn) =>
  storedType === "integer" || storedType === "real" || storedType === "decimal";

/** Writes MySQL's SQL. */
export class MysqlWriter extends SqlWriter {
  /** What a refusal calls the database: a write MySQL can't do, MariaDB can't either. */
  readonly databaseName: string = "MySQL";

  /**
   * The collation the comparisons Arbor writes for its own purposes compare text in: binary, and
   * with no padding, so a change of case or of trailing spaces is a change.
   */
  readonly exactCollation: string = "utf8mb4_0900_bin";

  /**
   * Whether a JSON value compares as its text: MariaDB's JSON is LONGTEXT, which keeps its text as
   * written, and has no `CAST(… AS JSON)`. MySQL's JSON column keeps the value, compared as JSON.
   */
  readonly isJsonText: boolean = false;

  /**
   * A real travels in a JSON value as its text, which MySQL converts to a `DOUBLE` exactly, where
   * its JSON parser rounds some doubles before 9.5 (#775).
   */
  override readonly realsInJson: RealsInJson = "text";

  /** A time travels as UTC text with no zone, which MySQL's `DATETIME` takes, where it refuses one. */
  override readonly datetimeText: DatetimeText = "zonelessUtc";

  /** The table whose rows the statement being written changes: an update's or a delete's. */
  #written: string | undefined;

  /** Every placeholder is `?`, bound in order. */
  placeholder(): string {
    return "?";
  }

  /** Backticks quote a name in any `sql_mode`; `"` quotes a string unless `ANSI_QUOTES` is on. */
  override quote(name: string): string {
    return `\`${name.replaceAll("`", "``")}\``;
  }

  /** `tree` as SQL, and how its rows are read back when it returns any it can't return itself (ADR-0026). */
  override write(tree: SqlTree): Written {
    const written = super.write(tree);
    const readBack =
      tree.kind === "insert"
        ? this.isReturning(tree)
          ? undefined
          : insertReadBack(this, tree)
        : tree.kind === "update"
          ? updateReadBack(this, tree)
          : undefined;
    return readBack === undefined ? written : { ...written, readBack };
  }

  /** Whether `insert` returns its rows itself: MySQL has no RETURNING, so its rows are read back. */
  isReturning(_insert: Insert): boolean {
    return false;
  }

  override statement(tree: SqlTree, out: Out): string {
    if (tree.kind === "insert") {
      const returned = this.isReturning(tree) ? super.returning(tree.returning) : "";
      return `${writeMysqlInsert(this, tree, out)}${returned}`;
    }
    this.#written = tree.kind === "update" || tree.kind === "delete" ? tree.table : undefined;
    try {
      return super.statement(tree, out);
    } finally {
      this.#written = undefined;
    }
  }

  /**
   * MySQL has no RETURNING: a write's rows are read back instead. An insert that returns its rows
   * itself (`isReturning`) is given its clause in `statement`.
   */
  override returning(): string {
    return "";
  }

  /**
   * Each row is a JSON array, its cells read by index into columns of their stored types, and
   * then as their rows hold them, in a derived table an upsert's update reads them from by name.
   */
  jsonRows(_table: string, columns: readonly string[], rows: JsonRows, out: Out): RowsSource {
    const names = columns.map((column) => this.quote(column));
    const defined = names.map((name, index) =>
      jsonColumn(name, rows.storedTypes[index]!, `$[${index}]`),
    );
    const cells = names.map(
      (name, index) => `${this.cellValue(`cells.${name}`, rows.storedTypes[index]!)} AS ${name}`,
    );
    const table = `JSON_TABLE(${this.expr(rows.json, out)}, '$[*]' COLUMNS (${defined.join(", ")})) AS cells`;
    return {
      select: names.map((name) => `${incomingRow}.${name}`).join(", "),
      from: `(SELECT ${cells.join(", ")} FROM ${table}) AS ${incomingRow}`,
    };
  }

  /** A list compared ignoring case has its cells each lowercased (#745). */
  inList({ value, list }: InList, out: Out): string {
    const written = this.expr(value, out);
    const cells = this.#listTable(list, { ordered: false }, out);
    const cell = this.cellValue("cell", list.storedType);
    return `${written} IN (SELECT ${list.foldsCase === true ? `lower(${cell})` : cell} FROM ${cells})`;
  }

  /** `<=>` matches a NULL in the list too; the first place a value has is its own. */
  placeInList({ value, list }: PlaceInList, out: Out): string {
    const cells = this.#listTable(list, { ordered: true }, out);
    const cell = this.cellValue("cell", list.storedType);
    return `(SELECT MIN(place) FROM ${cells} WHERE ${cell} <=> ${this.expr(value, out)})`;
  }

  /** A JSON_TABLE column's value as its row holds it: bytes from their hex text, and text unquoted. */
  cellValue(column: string, storedType: AttributeType): string {
    return cellValue(column, storedType);
  }

  /** A list's cells as a JSON_TABLE, each in a column of their stored type, with its place if `ordered`. */
  #listTable(list: InList["list"], { ordered }: { ordered: boolean }, out: Out): string {
    const { isJsonText } = this;
    const bound = this.bindList(list, JSON.stringify(listCells(list, this)), out);
    const place = ordered ? "place FOR ORDINALITY, " : "";
    const cell = listColumn("cell", list.storedType, { path: "$", isJsonText });
    return `JSON_TABLE(${bound}, '$[*]' COLUMNS (${place}${cell})) AS list`;
  }

  /**
   * The write alone, carrying its marker: its driver reads how many rows it changed before the
   * batch commits, and rolls the batch back with the marker when none (ADR-0024). MySQL's errors
   * don't repeat a refused JSON path, so a guard in SQL couldn't say which write was stale.
   */
  writeGuarded({ write, marker }: GuardedWrite): Written[] {
    return [{ ...this.write(write), guardMarker: String(marker.value) }];
  }

  /** A value as text in the exact collation, for a mixed-type link (#596). */
  override asText({ value }: AsText, out: Out): string {
    return `CAST(${this.expr(value, out)} AS CHAR) COLLATE ${this.exactCollation}`;
  }

  /** A link's text is compared in the exact collation already. */
  override exactText({ value }: ExactText, out: Out): string {
    return this.asText({ kind: "asText", value }, out);
  }

  /** A number key of another type than the column it links to compares as a `DOUBLE` (#625). */
  override linkedKey({ key, keyColumn, linked }: LinkedKey, out: Out): string {
    const written = this.expr(key, out);
    const isOtherNumber =
      isNumber(keyColumn) && isNumber(linked) && keyColumn.storedType !== linked.storedType;
    return isOtherNumber ? `CAST(${written} AS DOUBLE)` : written;
  }

  /**
   * MySQL refuses a limit in an `IN` subquery, and an update or a delete whose subquery reads the
   * table it writes, but takes both in a derived table, which it reads in full first.
   */
  override subquery(subquery: Select | Limited, out: Out): string {
    if (subquery.kind === "select" && this.#written === undefined)
      return super.subquery(subquery, out);
    return derived(super.subquery(subquery, out));
  }

  /** A select of the table the statement writes goes in a derived table, for the reason `subquery` gives. */
  override readSelect(select: Select, out: Out): string {
    const written = super.readSelect(select, out);
    return select.from === this.#written ? derived(written) : written;
  }

  /**
   * The rows a select picks, from a derived table, which MySQL materializes: it refuses a
   * subquery of the table a statement writes, and a limit in an `IN` subquery.
   */
  override picked({ keys, select }: Picked, out: Out): string {
    return `${this.expr(keyOf(keys), out)} IN (${this.subquery({ kind: "limited", select }, out)})`;
  }

  /**
   * MySQL finds rows past a row by reading every one, so each value is compared in turn, which its
   * index on them serves (#650): `(a > ? OR (a = ? AND b > ?))`.
   */
  override compareRows({ operator, left, right }: CompareRows, out: Out): string {
    const strict = operator.startsWith(">") ? ">" : "<";
    const from = (index: number): string => {
      const compared = (by: string) =>
        `${this.expr(left[index]!, out)} ${by} ${this.expr(right[index]!, out)}`;
      if (index === left.length - 1) return compared(operator);
      return `(${compared(strict)} OR (${compared("=")} AND ${from(index + 1)}))`;
    };
    return from(0);
  }

  /** An offset alone is written after the most rows a limit takes. */
  override pagination({ limit, offset }: Select, out: Out): string {
    if (limit === undefined && offset === undefined) return "";
    const limited = ` LIMIT ${limit === undefined ? allRows : this.expr(limit, out)}`;
    return offset === undefined ? limited : `${limited} OFFSET ${this.expr(offset, out)}`;
  }

  /**
   * MySQL has no `NULLS FIRST` or `NULLS LAST`: placed NULLs sort by whether the value is one, and
   * a list's missing place as a place before or past every other.
   */
  override ordered({ value, direction, nulls }: Ordered, out: Out): string {
    if (nulls !== undefined && value.kind === "placeInList") {
      // A place is a count from 1: one sort key, so its list is bound once.
      const isLowest = (nulls === "first") === (direction === "asc");
      const place = `COALESCE(${this.expr(value, out)}, ${isLowest ? "0" : allRows})`;
      return `${place} ${direction.toUpperCase()}`;
    }
    const written = `${this.expr(value, out)} ${direction.toUpperCase()}`;
    if (nulls === undefined) return written;
    const isNull = `${this.expr(value, out)} IS NULL ${nulls === "first" ? "DESC" : "ASC"}`;
    return `${isNull}, ${written}`;
  }

  override incoming(column: string): string {
    return `${incomingRow}.${this.quote(column)}`;
  }

  /** `<=>` is `IS NOT DISTINCT FROM`; text compares in the exact collation, so case counts (#697). */
  override unchanged(table: string, set: UpsertSet, out: Out): string {
    const left = this.expr({ kind: "column", table, column: set.column }, out);
    const right = this.setValue(set.value, out);
    if (set.isJson) return `${left} <=> ${this.#asJson(right)}`;
    if (!set.isText) return `${left} <=> ${right}`;
    return `${left} COLLATE ${this.exactCollation} <=> ${right}`;
  }

  /** A json attribute's value in a condition is read as JSON: MySQL compares JSON text as a string. */
  override expr(expr: Expr, out: Out): string {
    const written = super.expr(expr, out);
    return expr.kind === "param" && expr.isJson === true ? this.#asJson(written) : written;
  }

  /** `written`, JSON text, as JSON, unless JSON compares as its text. */
  #asJson(written: string): string {
    return this.isJsonText ? written : `CAST(${written} AS JSON)`;
  }
}
