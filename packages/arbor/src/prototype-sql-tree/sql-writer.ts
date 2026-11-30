// PROTOTYPE (#660), never merged: the SQL SQLite and Postgres share for an insert or upsert, written from its tree, placeholders numbered as they're written.
import type { CellType, Expr, Insert, Returning, UpsertSet } from "./tree.ts";

/** A statement's SQL text and its bound values, in their placeholders' order. */
export interface Written {
  sql: string;
  params: unknown[];
}

/** What one write is collecting: the values bound so far. */
export interface Out {
  readonly params: unknown[];
}

/** Writes a statement's tree as SQL. A family of databases extends it with what it writes differently. */
export abstract class SqlWriter {
  /** The placeholder for the `index`th bound value, from 1. */
  protected abstract placeholder(index: number): string;

  /** The SELECT list and FROM that read `columns`' cells from rows bound as one JSON value. */
  protected abstract jsonRows(
    table: string,
    columns: readonly string[],
    { cells, json }: { cells: readonly CellType[]; json: Expr },
    out: Out,
  ): { select: string; from: string };

  write(insert: Insert): Written {
    const out: Out = { params: [] };
    return { sql: this.insert(insert, out), params: out.params };
  }

  quote(name: string): string {
    return `"${name.replaceAll('"', '""')}"`;
  }

  protected insert(insert: Insert, out: Out): string {
    const table = this.quote(insert.table);
    const rows = this.rows(insert, out);
    const conflict = insert.conflict === undefined ? "" : this.conflict(insert, out);
    return `INSERT INTO ${table} ${rows}${conflict}${this.returning(insert.returning)}`;
  }

  protected rows({ table, columns, rows }: Insert, out: Out): string {
    if (rows.kind === "defaultValues") return "DEFAULT VALUES";
    const list = `(${columns.map((column) => this.quote(column)).join(", ")})`;
    if (rows.kind === "values") {
      return `${list} VALUES (${rows.values.map((value) => this.expr(value, out)).join(", ")})`;
    }
    const { select, from } = this.jsonRows(this.quote(table), columns, rows, out);
    // `WHERE true` keeps SQLite from reading ON CONFLICT as part of the SELECT.
    return `${list} SELECT ${select} FROM ${from} WHERE true`;
  }

  protected conflict({ table, conflict }: Insert, out: Out): string {
    if (conflict === undefined) return "";
    if (conflict.kind === "skip") return " ON CONFLICT DO NOTHING";
    const target = conflict.target.map((column) => this.quote(column)).join(", ");
    if (conflict.sets.length === 0) return ` ON CONFLICT (${target}) DO NOTHING`;
    const written = conflict.sets.map(
      (set) => `${this.quote(set.column)} = ${this.setValue(set.value, out)}`,
    );
    if (conflict.touch !== undefined) {
      written.push(this.touch(table, { sets: conflict.sets, touch: conflict.touch }, out));
    }
    return ` ON CONFLICT (${target}) DO UPDATE SET ${written.join(", ")}${this.ownedBy(table, conflict.ownedBy)}`;
  }

  /** `touch` kept as the clashing row's when every set value is the one it already holds (#36). */
  protected touch(
    table: string,
    { sets, touch }: { sets: readonly UpsertSet[]; touch: string },
    out: Out,
  ): string {
    const unchanged = sets.map((set) => this.unchanged(table, set, out)).join(" AND ");
    const kept = this.expr({ kind: "column", table, column: touch }, out);
    const given = this.expr({ kind: "incoming", column: touch }, out);
    return `${this.quote(touch)} = CASE WHEN ${unchanged} THEN ${kept} ELSE ${given} END`;
  }

  /** Whether the clashing row already holds what `set` would set, NULL the same as NULL. */
  protected unchanged(table: string, set: UpsertSet, out: Out): string {
    const left = this.expr({ kind: "column", table, column: set.column }, out);
    return `${left} IS NOT DISTINCT FROM ${this.setValue(set.value, out)}`;
  }

  protected ownedBy(table: string, ownedBy: readonly string[]): string {
    if (ownedBy.length === 0) return "";
    const out: Out = { params: [] };
    const same = ownedBy.map(
      (column) =>
        `${this.expr({ kind: "column", table, column }, out)} = ${this.expr({ kind: "incoming", column }, out)}`,
    );
    return ` WHERE ${same.join(" AND ")}`;
  }

  /** A value an update sets: a fragment in parentheses, so its precedence is its own. */
  protected setValue(value: Expr, out: Out): string {
    const text = this.expr(value, out);
    return value.kind === "raw" ? `(${text})` : text;
  }

  protected returning(returning: Returning | undefined): string {
    if (returning === undefined) return "";
    if (returning.kind === "row") return " RETURNING *";
    return ` RETURNING ${returning.columns.map((column) => this.quote(column)).join(", ")}`;
  }

  expr(expr: Expr, out: Out): string {
    switch (expr.kind) {
      case "param":
        out.params.push(expr.value);
        return this.placeholder(out.params.length);
      case "column":
        return expr.table === undefined
          ? this.quote(expr.column)
          : `${this.quote(expr.table)}.${this.quote(expr.column)}`;
      case "incoming":
        return this.incoming(expr.column);
      case "raw":
        return expr.parts
          .map((part) => (typeof part === "string" ? part : this.expr(part, out)))
          .join("");
    }
  }

  /** The new row's `column`, in an upsert's update. */
  protected incoming(column: string): string {
    return `excluded.${this.quote(column)}`;
  }
}
