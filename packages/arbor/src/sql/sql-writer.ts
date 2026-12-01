// Writing a statement's tree as SQL text and its bound values: what every database writes alike, which a family of databases extends with what it writes its own way (ADR-0026).
import { valueMark } from "../dialect.ts";
import { writeInsert } from "./insert-writer.ts";
import type { Expr, JsonRows, SqlTree, UpsertSet } from "./tree.ts";

/** A statement's SQL text and its bound values, in their placeholders' order. */
export interface Written {
  sql: string;
  params: unknown[];
}

/** What one write is collecting: the values bound so far. */
export interface Out {
  readonly params: unknown[];
}

/** The SELECT list and FROM that read bulk rows' cells from their one bound JSON value. */
export interface RowsSource {
  select: string;
  from: string;
}

/**
 * Writes a statement's tree as SQL. Each family of databases extends it with what it writes its
 * own way, such as bulk rows read from JSON; the kinds of statement are written by their own
 * modules, through these methods.
 */
export abstract class SqlWriter {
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

  /** `tree` as SQL, with the values it binds. */
  write(tree: SqlTree): Written {
    const out: Out = { params: [] };
    return { sql: writeInsert(this, tree, out), params: out.params };
  }

  /**
   * A bound value's placeholder: a mark the executor writes as its database's own when it sends
   * the statement, as it does the compiler's.
   */
  placeholder(): string {
    return valueMark;
  }

  /** A table's or column's name, quoted. */
  quote(name: string): string {
    return `"${name.replaceAll('"', '""')}"`;
  }

  /** A value as SQL, what it binds added to `out`. */
  expr(expr: Expr, out: Out): string {
    switch (expr.kind) {
      case "param":
        out.params.push(expr.value);
        return this.placeholder();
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
