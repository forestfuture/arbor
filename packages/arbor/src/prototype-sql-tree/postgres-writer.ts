// PROTOTYPE (#660), never merged: Postgres's SQL for an insert or upsert: numbered placeholders, bulk rows read into the table's own column types, json compared as text.
import { type Out, SqlWriter } from "./sql-writer.ts";
import type { CellType, Expr, UpsertSet } from "./tree.ts";

/** A text literal, as an escape string, so it reads the same whatever `standard_conforming_strings` is. */
const literal = (text: string) => `E'${text.replaceAll("\\", "\\\\").replaceAll("'", "''")}'`;

/** `selected` from a query of `table` (quoted) that finds no row: NULL, of its type there. */
const noRowOf = (table: string, selected: string) =>
  `(SELECT ${selected} FROM ${table} WHERE false)`;

/** A function call takes at most 100 arguments: 50 key and value pairs to an object. */
const pairsPerObject = 50;

function jsonObject(pairs: readonly string[]): string {
  const parts: string[] = [];
  for (let start = 0; start < pairs.length; start += pairsPerObject) {
    parts.push(`jsonb_build_object(${pairs.slice(start, start + pairsPerObject).join(", ")})`);
  }
  return parts.join(" || ");
}

export class PostgresWriter extends SqlWriter {
  protected placeholder(index: number): string {
    return `$${index}`;
  }

  /** `json` has no equality operator, so a json attribute's values are compared as text. */
  protected override unchanged(table: string, set: UpsertSet, out: Out): string {
    if (!set.isJson) return super.unchanged(table, set, out);
    const left = this.expr({ kind: "column", table, column: set.column }, out);
    const right = this.setValue(set.value, out);
    return `CAST(${left} AS TEXT) IS NOT DISTINCT FROM CAST(${right} AS TEXT)`;
  }

  /** Each row's cells become an object of its columns, read into a record of `table`. */
  protected jsonRows(
    table: string,
    columns: readonly string[],
    { cells, json }: { cells: readonly CellType[]; json: Expr },
    out: Out,
  ): { select: string; from: string } {
    const pairs = columns.map(
      (column, index) => `${literal(column)}, ${this.#cell(table, column, cells[index], index)}`,
    );
    const emptyRow = noRowOf(table, `COALESCE(${table}.*)`);
    return {
      select: columns.map((column) => `row.${this.quote(column)}`).join(", "),
      from:
        `jsonb_array_elements(${this.expr(json, out)}::jsonb) AS cells, ` +
        `jsonb_populate_record(${emptyRow}, ${jsonObject(pairs)}) AS row`,
    };
  }

  #cell(table: string, column: string, type: CellType | undefined, index: number): string {
    if (type === "binary") return `to_jsonb(decode(cells ->> ${index}, 'hex'))`;
    if (type !== "json") return `cells -> ${index}`;
    const columnType = `pg_typeof(${noRowOf(table, this.quote(column))})`;
    return (
      `CASE WHEN ${columnType} IN ('json'::regtype, 'jsonb'::regtype) ` +
      `THEN (cells ->> ${index})::jsonb ELSE cells -> ${index} END`
    );
  }
}

export const postgresWriter = new PostgresWriter();
