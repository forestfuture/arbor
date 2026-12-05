// What the core needs from a kind of database besides sending statements: its SQL and limits, reading its errors, and finding a Model's database.
import type { AnyDatabase } from "./database.ts";
import type { DatetimeText } from "./datetime-text.ts";
import type { RealsInJson } from "./reals-in-json.ts";
import type { SqlWriter } from "./sql/sql-writer.ts";

/** What a database's error says about a constraint that failed. */
export interface ConstraintFailure {
  kind: "unique" | "notNull" | "foreignKey" | "check";
  /** The table the error names, if it names one. */
  table: string | undefined;
  /** The columns the error names, if any. */
  columns: string[];
}

/**
 * What a generated schema names (`adapter: d1({ binding: "DB" })`): the kind of database its
 * Models are on, and which of its databases. Made by an adapter's own function.
 */
export interface SchemaAdapter {
  readonly adapter: Adapter;
  /** The database's name in the app's config, its Binding: on D1, a Wrangler binding (`DB`). */
  readonly binding: string;
}

/** One kind of database (ADR-0016). A `Driver` sends to one database of that kind. */
export interface Adapter {
  /** What the database is called in messages. */
  readonly name: string;
  /** Writes the statements the compiler builds as trees in the database's SQL (ADR-0026). */
  readonly writer: SqlWriter;
  /** The most values one statement can bind. */
  readonly maxBoundValues: number;
  /**
   * The most UTF-8 bytes one bound value may hold, when the database caps it: a bulk write whose
   * rows would pass it is sent as several statements, in one atomic batch (#392).
   */
  readonly maxValueBytes?: number;
  /**
   * How a datetime is sent (#697): as ISO text (`iso`, the default) or as zoneless UTC text
   * (`zonelessUtc`, `2026-01-02 03:04:05.123`), for a database that refuses a zone in a datetime.
   */
  readonly datetimeText?: DatetimeText;
  /**
   * How a real is sent in a JSON value, a bulk write's rows or a list's cells (#775): as a JSON
   * number (`number`, the default), or as its text (`text`), for a database whose JSON parser can
   * round a double that its conversion from text keeps exact, as MySQL's does before 9.5.
   */
  readonly realsInJson?: RealsInJson;
  /** What `error` says failed, or undefined when it isn't a constraint failure. */
  constraintFailure(error: unknown): ConstraintFailure | undefined;
  /** The table `error` says doesn't exist, or undefined when it says something else. */
  missingTable(error: unknown): string | undefined;
  /** The error to throw when `error` means the query couldn't run here at all, or undefined. */
  refusal(error: unknown): Error | undefined;
  /**
   * The database a query from a Model's statics uses now: one of the request's, `requested`, or
   * this adapter's own for `binding`, the name in the Model's schema. A Model with no schema has
   * none. Throws `NoDatabase` when there isn't one.
   */
  databaseFor(binding: string | undefined, requested: readonly AnyDatabase[]): Promise<AnyDatabase>;
}
