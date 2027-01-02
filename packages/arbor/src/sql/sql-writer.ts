// Writing a statement's tree as SQL text and its bound values: what every database writes alike, which a family of databases extends with what it writes its own way (ADR-0026).
import type { StatementResult } from "../driver.ts";
import { Filtered } from "../filtering.ts";
import type { DatetimeText } from "../datetime-text.ts";
import { cellInJson, type RealsInJson } from "../json-cells.ts";
import type { AttributeType } from "../metadata.ts";
import { writeInsert } from "./insert-writer.ts";
import { quoteIdentifier } from "./quote.ts";
import { likeEscape, likePattern } from "./text-patterns.ts";
import { writeDelete, writeUpdate, writeCounterValue } from "./update-writer.ts";
import { writeAggregation, writePredicate, writeReadValue, writeSelect } from "./select-writer.ts";
import {
  keyOf,
  type AsText,
  type CellType,
  type CompareRows,
  type ExactText,
  type CountedRemoval,
  type Expr,
  type GuardedWrite,
  type InList,
  type InRows,
  type JsonRows,
  type Limited,
  type LinkedKey,
  type Ordered,
  type Picked,
  type PlaceInList,
  type Predicate,
  type Returning,
  type Select,
  type SqlTree,
  type TextPattern,
  type UpsertSet,
  type ValueList,
} from "./tree.ts";

/** A statement's SQL text and its bound values, in their placeholders' order. */
export interface Written {
  sql: string;
  params: unknown[];
  /**
   * How the rows it would return are read, where its database has no `RETURNING` (ADR-0026): sent
   * after it, inside its transaction.
   */
  readBack?: ReadBack;
  /**
   * A locked write's marker (#357), where its database checks the stale guard in its driver: when
   * it changed no row, the batch is rolled back with an error saying the marker (ADR-0024).
   */
  guardMarker?: string;
  /**
   * The tree it was written from, and the writer that wrote it: a database whose writer is
   * another, as MariaDB's is where its adapter writes MySQL's SQL ahead, writes it again (#698).
   */
  source?: { readonly tree: SqlTree; readonly writer: SqlWriter };
}

/**
 * Reads back a write's rows from its result: the read to send after it, in its transaction, or
 * the rows when its result says them already (a generated key, from its insert id).
 */
export type ReadBack = (result: StatementResult) => Written | { rows: Record<string, unknown>[] };

/**
 * What one statement is collecting: the values bound so far, each numbered by its place. A
 * statement written inside another shares its `Out`, through `statement`.
 */
export interface Out {
  readonly params: unknown[];
}

/** The SELECT list and FROM that read bulk rows' cells from their one bound JSON value. */
export interface RowsSource {
  select: string;
  from: string;
}

/** What a writer reading a cell of `storedType` from JSON needs to know of it. */
function cellTypeOf(storedType: AttributeType): CellType {
  return storedType === "binary" || storedType === "json" ? storedType : "plain";
}

/**
 * Writes a statement's tree as SQL. Each family of databases extends it with what it writes its
 * own way, such as bulk rows read from JSON; the kinds of statement are written by their own
 * modules, through these methods.
 */
export abstract class SqlWriter {
  /**
   * How a real is sent in a JSON value (#775): as a JSON number (`number`), or as its text
   * (`text`), for a database whose JSON parser can round a double that its conversion from text
   * keeps exact. The compiler takes the adapter's writer's for a bulk write's rows, and SQLite's
   * and MySQL's writers their own for a list's cells, which they bind as one JSON value too.
   */
  readonly realsInJson: RealsInJson = "number";

  /**
   * How a datetime is sent (#697, #786): as ISO text (`iso`), or as zoneless UTC text
   * (`zonelessUtc`, `2026-01-02 03:04:05.123`), for a database that refuses a zone in a datetime.
   * The compiler takes the adapter's writer's for a bulk write's rows, and SQLite's and MySQL's
   * writers take their own for a list's cells. MySQL's driver binds a datetime in MySQL's
   * writer's `datetimeText`.
   */
  readonly datetimeText: DatetimeText = "iso";

  /**
   * The SELECT list and FROM that read `columns`' cells from `rows`, bound as one JSON value, for
   * an insert into `table` (quoted).
   */
  abstract jsonRows(
    table: string,
    columns: readonly string[],
    rows: JsonRows,
    out: Out,
  ): RowsSource;

  /** The collation that tells every character apart, as SQL names it. */
  abstract readonly exactCollation: string;

  /**
   * The value is one of the list's cells: the list bound as one value, which its database reads
   * back as rows or an array.
   */
  abstract inList(inList: InList, out: Out): string;

  /**
   * The value's place in the list (#350), from 1: a NULL in the list included, and NULL for a
   * value not in it. The first place a value has is its own.
   */
  abstract placeInList(placeInList: PlaceInList, out: Out): string;

  /**
   * A guarded write's statements (#357): the write, its result first, and a check that fails the
   * batch with an error holding the marker when the write changed no row.
   */
  abstract writeGuarded(guarded: GuardedWrite): Written[];

  /**
   * A counted removal as one statement, or undefined where a removal can't return the rows it
   * removed to a statement that counts them: the counters are then taken down by a COUNT sent just
   * before it, which is exact where writes run one at a time.
   */
  writeCountedRemoval(_counted: CountedRemoval): Written | undefined {
    return undefined;
  }

  /**
   * How many rows a counted removal removed, read in the statement that removed them. Only a
   * writer whose `writeCountedRemoval` writes one writes it.
   */
  removedCount(): string {
    throw new TypeError(`${this.constructor.name} doesn't write a counted removal`);
  }

  /** The placeholder for the `index`th value a statement binds, from 1: `?`, or `$1`. */
  abstract placeholder(index: number): string;

  /**
   * `tree` as SQL, with the values it binds, numbered from 1. A statement inside another is
   * written with `statement` instead, so its placeholders continue the other's.
   */
  write(tree: SqlTree): Written {
    const out: Out = { params: [] };
    const sql = this.statement(tree, out);
    return { sql, params: out.params, source: { tree, writer: this } };
  }

  /**
   * `tree` as SQL, the values it binds added to `out`, numbered after those already there: a
   * statement inside another.
   */
  statement(tree: SqlTree, out: Out): string {
    switch (tree.kind) {
      case "insert":
        return writeInsert(this, tree, out);
      case "select":
        return writeSelect(this, tree, out);
      case "aggregation":
        return writeAggregation(this, tree, out);
      case "update":
        return writeUpdate(this, tree, out);
      case "delete":
        return writeDelete(this, tree, out);
    }
  }

  /** A table's or column's name, quoted. */
  quote(name: string): string {
    return quoteIdentifier(name);
  }

  /** A value as SQL, what it binds added to `out`. */
  expr(expr: Expr, out: Out): string {
    switch (expr.kind) {
      case "param":
        return this.#bind(expr.value, out);
      case "column":
        return this.#of(expr.table, this.quote(expr.column));
      case "incoming":
        return this.incoming(expr.column);
      case "raw":
        return expr.parts.map((part) => this.#rawPart(part, out)).join("");
      case "allColumns":
        return this.#of(expr.table, "*");
      case "counter":
      case "removedCount":
        return writeCounterValue(this, expr, out);
      case "lowered":
        return `lower(${this.expr(expr.value, out)})`;
      default:
        return writeReadValue(this, expr, out);
    }
  }

  /** `name` (written) of `table`, or alone. */
  #of(table: string | undefined, name: string): string {
    return table === undefined ? name : `${this.quote(table)}.${name}`;
  }

  /** A fragment's part: its own text, or what it interpolates. */
  #rawPart(part: string | Expr, out: Out): string {
    return typeof part === "string" ? part : this.expr(part, out);
  }

  /**
   * A condition: an `and`, `or`, `not`, subquery or fragment in parentheses, and a comparison,
   * range, NULL test, list, `EXISTS` or `1 = 0` (no row) as it is.
   */
  predicate(predicate: Predicate, out: Out): string {
    return writePredicate(this, predicate, out);
  }

  /**
   * A text pattern (#745), matched with `LIKE`, which compares as `=` does on the column: case
   * ignored by lowercasing both sides with the database's `lower()`.
   */
  textPattern(pattern: TextPattern, out: Out): string {
    const column = this.expr(pattern.value, out);
    const bound = this.bindText(likePattern(pattern), pattern.isFiltered, out);
    const like = `LIKE ${pattern.caseSensitive ? bound : `lower(${bound})`} ESCAPE '${likeEscape}'`;
    return pattern.caseSensitive ? `${column} ${like}` : `lower(${column}) ${like}`;
  }

  /** `text` bound, hidden from `onQuery` when it's a filtered attribute's: its placeholder. */
  bindText(text: string, isFiltered: boolean, out: Out): string {
    return this.#bind(isFiltered ? new Filtered(text) : text, out);
  }

  /** A value as text, for a mixed-type link (#596). */
  asText({ value }: AsText, out: Out): string {
    return `CAST(${this.expr(value, out)} AS TEXT)`;
  }

  /** A value as text, compared exactly: in the collation that tells every character apart. */
  exactText({ value }: ExactText, out: Out): string {
    return `CAST(${this.expr(value, out)} AS TEXT) COLLATE ${this.exactCollation}`;
  }

  /**
   * A link's key as it compares with the linked column. A database that compares numbers of any
   * type or width by their values, as SQLite does, selects it as it is.
   */
  linkedKey({ key }: LinkedKey, out: Out): string {
    return this.expr(key, out);
  }

  /** A subquery's SQL: a limited one as it is, its limit in the subquery. */
  subquery(subquery: Select | Limited, out: Out): string {
    return writeSelect(this, subquery.kind === "limited" ? subquery.select : subquery, out);
  }

  /**
   * The rows whose key's columns are among those a select picks, by its limit, offset or joins: an `IN`
   * subquery, its limit in the subquery.
   */
  picked({ keys, select }: Picked, out: Out): string {
    return `${this.expr(keyOf(keys), out)} IN (${writeSelect(this, select, out)})`;
  }

  /** Several values together compared with as many others (#650): `(a, b) > (?, ?)`. */
  compareRows({ operator, left, right }: CompareRows, out: Out): string {
    const written = this.expr({ kind: "row", values: left }, out);
    return `${written} ${operator} ${this.expr({ kind: "row", values: right }, out)}`;
  }

  /**
   * The columns hold one of the rows (#650): the rows bound as one JSON value, read back as a
   * bulk insert's are (`jsonRows`).
   */
  inRows({ value, table, columns, rows, isFiltered }: InRows, out: Out): string {
    const json = JSON.stringify(
      rows.map((row) =>
        row.map((cell, index) => cellInJson(columns[index]!.storedType, cell, this)),
      ),
    );
    const written = this.expr(value, out);
    const { select, from } = this.jsonRows(
      this.quote(table),
      columns.map(({ column }) => column),
      {
        kind: "jsonRows",
        json: { kind: "param", value: isFiltered ? new Filtered(json) : json },
        cells: columns.map(({ storedType }) => cellTypeOf(storedType)),
        storedTypes: columns.map(({ storedType }) => storedType),
        count: rows.length,
      },
      out,
    );
    return `${written} IN (SELECT ${select} FROM ${from})`;
  }

  /** ` RETURNING` the whole row, or these columns, or nothing. */
  returning(returning: Returning | undefined): string {
    if (returning === undefined) return "";
    if (returning.kind === "row") return " RETURNING *";
    return ` RETURNING ${this.quotedList(returning.columns)}`;
  }

  /** Columns' names, quoted and listed: `"a", "b"`. */
  quotedList(columns: readonly string[]): string {
    return columns.map((column) => this.quote(column)).join(", ");
  }

  /** A value an order sorts by, its direction, and where its NULLs go when it places them. */
  ordered({ value, direction, nulls }: Ordered, out: Out): string {
    const placed = nulls === undefined ? "" : ` NULLS ${nulls.toUpperCase()}`;
    return `${this.expr(value, out)} ${direction.toUpperCase()}${placed}`;
  }

  /** ` LIMIT` and ` OFFSET`, each when it's set. */
  pagination({ limit, offset }: Select, out: Out): string {
    let sql = "";
    if (limit !== undefined) sql += ` LIMIT ${this.expr(limit, out)}`;
    if (offset !== undefined) sql += ` OFFSET ${this.expr(offset, out)}`;
    return sql;
  }

  /** A list's placeholder, its `value` (the cells as its database reads them) bound. */
  bindList(list: ValueList, value: unknown, out: Out): string {
    return this.#bind(list.isFiltered ? new Filtered(value) : value, out);
  }

  /** `value` bound, after those `out` already binds: its placeholder. */
  #bind(value: unknown, out: Out): string {
    out.params.push(value);
    return this.placeholder(out.params.length);
  }

  /** The new row's `column`, in an upsert's update. */
  incoming(column: string): string {
    return `excluded.${this.quote(column)}`;
  }

  /** A value an update sets: a fragment in parentheses, so its precedence is its own. */
  setValue(value: Expr, out: Out): string {
    const text = this.expr(value, out);
    return value.kind === "raw" ? `(${text})` : text;
  }

  /**
   * Whether `table`'s clashing row already holds what `set` would set, NULL the same as NULL. An
   * upsert keeps a clashing row's `touch` column when every one does (#36).
   */
  unchanged(table: string, set: UpsertSet, out: Out): string {
    const left = this.expr({ kind: "column", table, column: set.column }, out);
    return `${left} IS NOT DISTINCT FROM ${this.setValue(set.value, out)}`;
  }
}
