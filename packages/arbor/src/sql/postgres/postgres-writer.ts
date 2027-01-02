// Postgres's SQL: bulk rows read from JSON into the table's own column types, json values compared as text, lists bound as arrays, keys of other number types linked, and the stale guard and counted removal as one statement around the write.
import { type Out, type RowsSource, SqlWriter, type Written } from "../sql-writer.ts";
import type {
  CellType,
  CountedRemoval,
  GuardedWrite,
  InList,
  InRows,
  JsonRows,
  LinkedKey,
  PlaceInList,
  UpsertSet,
} from "../tree.ts";
import { linkedKey, noRowOf } from "./number-links.ts";

/** A text literal, as an escape string, so it reads the same whatever `standard_conforming_strings` is. */
const literal = (text: string) => `E'${text.replaceAll("\\", "\\\\").replaceAll("'", "''")}'`;

/** A function call takes at most 100 arguments: 50 key and value pairs to an object. */
const pairsPerObject = 50;

/** One JSON object of `pairs`, joined from as many `jsonb_build_object` calls as they need. */
function jsonObject(pairs: readonly string[]): string {
  const parts: string[] = [];
  for (let start = 0; start < pairs.length; start += pairsPerObject) {
    parts.push(`jsonb_build_object(${pairs.slice(start, start + pairsPerObject).join(", ")})`);
  }
  return parts.join(" || ");
}

/** Writes Postgres's SQL. */
export class PostgresWriter extends SqlWriter {
  readonly exactCollation = '"C"';

  /** Placeholders are numbered: `$1`, `$2`. */
  placeholder(index: number): string {
    return `$${index}`;
  }

  /** A list compared ignoring case is text, its cells each lowercased (#745). */
  inList({ value, list }: InList, out: Out): string {
    const written = this.expr(value, out);
    const bound = this.bindList(list, [...list.cells], out);
    if (list.foldsCase !== true) return `${written} = ANY(${bound})`;
    return `${written} = ANY(ARRAY(SELECT lower(cell) FROM unnest(${bound}::text[]) AS cell))`;
  }

  /**
   * The rows' cells bound as an array for each column, compared as given: read into the table's own
   * row, as `jsonRows` does, text would be cut and numbers rounded to fit their columns, and match
   * another row. `= ANY` gives each array its column's type without its size, and `OR TRUE` keeps
   * it from being a condition.
   */
  override inRows({ value, columns, rows }: InRows, out: Out): string {
    const lists = columns.map((column, index) => {
      const cells = rows.map((row) => row[index]);
      return this.bindList({ ...column, cells }, cells, out);
    });
    const typed = value.values.map(
      (each, index) => `${this.expr(each, out)} = ANY(${lists[index]})`,
    );
    const row = this.expr(value, out);
    return `((${typed.join(" OR ")} OR TRUE) AND ${row} IN (SELECT * FROM unnest(${lists.join(", ")})))`;
  }

  /** `array_position` finds a NULL too, and gives a value's first place. */
  placeInList({ value, list }: PlaceInList, out: Out): string {
    const bound = this.bindList(list, [...list.cells], out);
    return `array_position(${bound}, ${this.expr(value, out)})`;
  }

  /**
   * The write returns a row if it changed one, and the statement casts the marker to an integer
   * when it returned none, which fails the transaction with the marker in its message (#357).
   * The cast is of the CASE, which reads the write's rows, so it can't be made before it runs.
   */
  writeGuarded({ write, marker }: GuardedWrite): Written[] {
    const out: Out = { params: [] };
    const sql = this.statement(write, out);
    const check = `CASE WHEN NOT EXISTS (SELECT FROM locked) THEN CAST(${this.expr(marker, out)} AS TEXT) END`;
    const guarded = `WITH locked AS (${sql} RETURNING 1) SELECT CAST(${check} AS INTEGER) AS stale`;
    return [{ sql: guarded, params: out.params }];
  }

  /**
   * The removal returns a row for each row it removed, which the counters' UPDATEs count, and the
   * statement selects how many as `removed`: a COUNT sent before it could miss a row another
   * request commits in between, on a snapshot of its own (#61).
   */
  override writeCountedRemoval({ removal, decrements }: CountedRemoval): Written {
    const out: Out = { params: [] };
    const removed = this.statement(removal, out);
    const ctes = decrements.map(
      (tree, index) => `counted${index} AS (${this.statement(tree, out)})`,
    );
    return {
      sql: `WITH removed AS (${removed} RETURNING 1), ${ctes.join(", ")} SELECT COUNT(*) AS removed FROM removed`,
      params: out.params,
    };
  }

  override removedCount(): string {
    return "(SELECT COUNT(*) FROM removed)";
  }

  override linkedKey({ key, keyColumn, linked }: LinkedKey, out: Out): string {
    return linkedKey(this.expr(key, out), keyColumn, linked);
  }

  /** `json` has no equality operator, so a json attribute's values are compared as text. */
  override unchanged(table: string, set: UpsertSet, out: Out): string {
    if (!set.isJson) return super.unchanged(table, set, out);
    const left = this.expr({ kind: "column", table, column: set.column }, out);
    const right = this.setValue(set.value, out);
    return `CAST(${left} AS TEXT) IS NOT DISTINCT FROM CAST(${right} AS TEXT)`;
  }

  /**
   * Each row's cells become an object of its columns, read into a record of `table`, so every
   * value converts to its column's own type as an insert's would. The record's type is a row of
   * `table` that a query finds none of. COALESCE makes `table.*` an expression, which is the
   * table's whole row: alone it would be its columns, and a bare `table` would be a column of
   * that name, should the table have one.
   */
  jsonRows(table: string, columns: readonly string[], rows: JsonRows, out: Out): RowsSource {
    const pairs = columns.map(
      (column, index) =>
        `${literal(column)}, ${this.#cell(table, { column, type: rows.cells[index] }, index)}`,
    );
    const emptyRow = noRowOf(table, `COALESCE(${table}.*)`);
    return {
      select: columns.map((column) => `row.${this.quote(column)}`).join(", "),
      from:
        `jsonb_array_elements(${this.expr(rows.json, out)}::jsonb) AS cells, ` +
        `jsonb_populate_record(${emptyRow}, ${jsonObject(pairs)}) AS row`,
    };
  }

  /**
   * A column's cell in a bulk row. Bytes are hex text in the JSON (#20), read as `bytea`, whose
   * JSON form (`"\\x0102"`) the row reads back as bytes. A json attribute's cell is its JSON's
   * text: read as JSON for a json or jsonb column, which would otherwise keep it as a JSON
   * string, and kept as that text for any other column.
   */
  #cell(
    table: string,
    { column, type }: { column: string; type: CellType | undefined },
    index: number,
  ): string {
    if (type === "binary") return `to_jsonb(decode(cells ->> ${index}, 'hex'))`;
    if (type !== "json") return `cells -> ${index}`;
    const columnType = `pg_typeof(${noRowOf(table, this.quote(column))})`;
    return (
      `CASE WHEN ${columnType} IN ('json'::regtype, 'jsonb'::regtype) ` +
      `THEN (cells ->> ${index})::jsonb ELSE cells -> ${index} END`
    );
  }
}
