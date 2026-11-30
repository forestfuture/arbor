// PROTOTYPE (#660), never merged and never run against MySQL: what a writer without RETURNING or ON CONFLICT overrides, to see whether the tree holds what it needs.
import { type Out, SqlWriter, type Written } from "./sql-writer.ts";
import type { CellType, Conflict, Expr, Insert, Returning, UpsertSet } from "./tree.ts";

/** What a write sends, and the columns it couldn't return, which the executor reads back by key. */
export interface WrittenWithoutReturning extends Written {
  readBack?: Returning;
}

/** The alias of a bulk insert's JSON_TABLE, and of one row's VALUES (MySQL 8.0.19's row alias). */
const rowsAlias = "new";

export class MySqlWriter extends SqlWriter {
  protected placeholder(): string {
    return "?";
  }

  override quote(name: string): string {
    return `\`${name.replaceAll("`", "``")}\``;
  }

  /** No RETURNING: the tree's `returning` is handed back for the executor to read. */
  override write(insert: Insert): WrittenWithoutReturning {
    const written = super.write(insert);
    return insert.returning === undefined ? written : { ...written, readBack: insert.returning };
  }

  protected override returning(): string {
    return "";
  }

  /** One row's VALUES takes the row alias, so the update can name the new row. */
  protected override rows(insert: Insert, out: Out): string {
    const rows = super.rows(insert, out);
    if (insert.rows.kind === "values" && insert.conflict !== undefined) {
      return `${rows} AS ${rowsAlias}`;
    }
    return rows.replace(/ WHERE true$/, "");
  }

  /**
   * The cells as JSON_TABLE's columns. JSON_TABLE needs each column's SQL type, which the tree's
   * CellType doesn't say: `TEXT` stands in here, and the attribute types ticket decides.
   */
  protected jsonRows(
    _table: string,
    columns: readonly string[],
    { cells, json }: { cells: readonly CellType[]; json: Expr },
    out: Out,
  ): { select: string; from: string } {
    const defined = columns.map(
      (column, index) =>
        `${this.quote(column)} ${cells[index] === "json" ? "JSON" : "TEXT"} PATH '$[${index}]'`,
    );
    return {
      select: columns.map((column) => `${rowsAlias}.${this.quote(column)}`).join(", "),
      from: `JSON_TABLE(${this.expr(json, out)}, '$[*]' COLUMNS (${defined.join(", ")})) AS ${rowsAlias}`,
    };
  }

  /**
   * ON DUPLICATE KEY UPDATE: no target (it fires on any unique index), skip as a column set to
   * itself, the touch first (assignments run left to right, so it must compare before the sets
   * change them), and `ownedBy` as a condition in each assignment, since the clause has no WHERE.
   */
  protected override conflict({ table, columns, conflict }: Insert, out: Out): string {
    if (conflict === undefined) return "";
    const first = this.quote(columns[0] ?? "id");
    if (conflict.kind === "skip" || conflict.sets.length === 0) {
      return ` ON DUPLICATE KEY UPDATE ${first} = ${first}`;
    }
    const owned = this.#owned(table, conflict);
    const written: string[] = [];
    if (conflict.touch !== undefined) {
      const touch = this.touch(table, { sets: conflict.sets, touch: conflict.touch }, out);
      written.push(this.#ownedOnly(table, touch, { owned, out }));
    }
    for (const set of conflict.sets) {
      const assignment = `${this.quote(set.column)} = ${this.setValue(set.value, out)}`;
      written.push(this.#ownedOnly(table, assignment, { owned, out }));
    }
    return ` ON DUPLICATE KEY UPDATE ${written.join(", ")}`;
  }

  /** `<=>` is MySQL's IS NOT DISTINCT FROM. */
  protected override unchanged(table: string, set: UpsertSet, out: Out): string {
    const left = this.expr({ kind: "column", table, column: set.column }, out);
    return `${left} <=> ${this.setValue(set.value, out)}`;
  }

  protected override incoming(column: string): string {
    return `${rowsAlias}.${this.quote(column)}`;
  }

  #owned(table: string, conflict: Extract<Conflict, { kind: "update" }>): string | undefined {
    if (conflict.ownedBy.length === 0) return undefined;
    const out: Out = { params: [] };
    return conflict.ownedBy
      .map(
        (column) =>
          `${this.expr({ kind: "column", table, column }, out)} = ${this.incoming(column)}`,
      )
      .join(" AND ");
  }

  /** `c = v` as `c = IF(owned, v, c)`: a row another owner has keeps its value. */
  #ownedOnly(
    table: string,
    assignment: string,
    { owned, out }: { owned: string | undefined; out: Out },
  ): string {
    if (owned === undefined) return assignment;
    const [column, value] = assignment.split(/ = (.*)/s) as [string, string];
    const kept = `${this.quote(table)}.${column}`;
    void out;
    return `${column} = IF(${owned}, ${value}, ${kept})`;
  }
}

export const mysqlWriter = new MySqlWriter();
