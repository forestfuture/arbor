// What a database needs that its writer doesn't write yet: its placeholders, written once the SQL is complete, and its byte limit.
import type { CompiledSql } from "./compiler.ts";

/**
 * Where compiled SQL binds a value, in its own order. A dialect writes each as its database's
 * placeholder once the SQL is complete, so a `?` in a raw `sql` fragment's text (Postgres's jsonb
 * operator) is never read as one. NUL, since no database accepts it in a statement's text.
 */
export const valueMark = "\u0000";

/** What a database needs in its own form that its writer doesn't write yet: its placeholders and its byte limit. */
export interface Dialect {
  /** The placeholder for the `index`th bound value, from 1: `?`, or `$1`. */
  placeholder(index: number): string;
  /**
   * The most UTF-8 bytes one bound value may hold, when the database caps it: a bulk write whose
   * rows would pass it is sent as several statements, in one atomic batch (#392).
   */
  maxValueBytes?: number;
}

/** `compiled` with each `valueMark` written as `dialect`'s placeholder: the SQL as it's sent. */
export function withPlaceholders(dialect: Dialect, compiled: CompiledSql): CompiledSql {
  if (!compiled.sql.includes(valueMark)) return compiled;
  let index = 0;
  const sql = compiled.sql.replaceAll(valueMark, () => dialect.placeholder(++index));
  return { ...compiled, sql };
}
