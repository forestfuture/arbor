// PROTOTYPE (#660), never merged: SQLite's SQL for an insert or upsert, which is D1's and any other SQLite's.
import { type Out, SqlWriter } from "./sql-writer.ts";
import type { CellType, Expr } from "./tree.ts";

export class SqliteWriter extends SqlWriter {
  protected placeholder(): string {
    return "?";
  }

  // Bytes are hex text in the JSON (#20).
  protected jsonRows(
    _table: string,
    _columns: readonly string[],
    { cells, json }: { cells: readonly CellType[]; json: Expr },
    out: Out,
  ): { select: string; from: string } {
    const select = cells
      .map((type, index) => {
        const cell = `value ->> '$[${index}]'`;
        return type === "binary" ? `unhex(${cell})` : cell;
      })
      .join(", ");
    return { select, from: `json_each(${this.expr(json, out)})` };
  }
}

export const sqliteWriter = new SqliteWriter();
