// SQLite's SQL, which is D1's and any other SQLite's: bulk rows read from JSON with json_each.
import { type Out, type RowsSource, SqlWriter } from "../sql-writer.ts";
import type { JsonRows } from "../tree.ts";

/** Writes SQLite's SQL. */
export class SqliteWriter extends SqlWriter {
  /** Each row is a JSON array, its cells read by index; bytes are hex text in the JSON (#20). */
  jsonRows(_table: string, _columns: readonly string[], rows: JsonRows, out: Out): RowsSource {
    const select = rows.cells
      .map((type, index) => {
        const cell = `value ->> '$[${index}]'`;
        return type === "binary" ? `unhex(${cell})` : cell;
      })
      .join(", ");
    return { select, from: `json_each(${this.expr(rows.json, out)})` };
  }
}
