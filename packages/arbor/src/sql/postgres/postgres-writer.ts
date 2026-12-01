// Postgres's SQL: bulk rows read from JSON into the table's own column types, and json values compared as text.
import { type Out, type RowsSource, SqlWriter } from "../sql-writer.ts";
import type { CellType, JsonRows, UpsertSet } from "../tree.ts";

/** A text literal, as an escape string, so it reads the same whatever `standard_conforming_strings` is. */
const literal = (text: string) => `E'${text.replaceAll("\\", "\\\\").replaceAll("'", "''")}'`;

/** `selected` from a query of `table` (quoted) that finds no row: NULL, of its type there. */
const noRowOf = (table: string, selected: string) =>
  `(SELECT ${selected} FROM ${table} WHERE false)`;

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
