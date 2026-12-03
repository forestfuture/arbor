// Reading MySQL's and MariaDB's errors by their numbers (constraint failures and a missing table), once the values MySQL wrote in them are stripped; and the columns of the unique index a duplicate clashed on, which its error names only by the index.
import type { ConstraintFailure } from "@forestfuture/arbor/adapter";

/** The fields of a mysql2 error this adapter reads. */
interface MysqlError {
  errno?: unknown;
  message?: unknown;
  sqlMessage?: unknown;
  stack?: unknown;
}

const kinds: Record<number, ConstraintFailure["kind"]> = {
  1062: "unique",
  1048: "notNull",
  1364: "notNull",
  1451: "foreignKey",
  1452: "foreignKey",
  3819: "check",
  4025: "check",
};

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

const fields = (error: unknown): MysqlError => (isObject(error) ? (error as MysqlError) : {});

const text = (value: unknown) => (typeof value === "string" ? value : undefined);

/** A unique failure's index: its table and its name, as MySQL names it (`users.email`). */
export interface UniqueIndex {
  table: string;
  index: string;
}

/** The columns read for a unique failure's index, kept with its error. */
const indexColumns = new WeakMap<object, string[]>();

/** The table of the statement each error failed, where its driver knows it. */
const failedTables = new WeakMap<object, string>();

/** `error`, kept with the table of the statement that failed with it. */
export function failedOn(error: unknown, table: string): unknown {
  if (isObject(error)) failedTables.set(error, table);
  return error;
}

/**
 * The index a unique failure's message names: by its table on MySQL (`… for key 'users.email'`),
 * and alone on MariaDB (`… for key 'email'`), whose table is the failed statement's.
 */
export function uniqueIndexOf(error: unknown): UniqueIndex | undefined {
  const failed = fields(error);
  if (failed.errno !== 1062) return undefined;
  const key = /for key '([^']+)'$/.exec(text(failed.message) ?? "")?.[1];
  if (key === undefined) return undefined;
  const dot = key.indexOf(".");
  if (dot !== -1) return { table: key.slice(0, dot), index: key.slice(dot + 1) };
  const table = isObject(error) ? failedTables.get(error) : undefined;
  return table === undefined ? undefined : { table, index: key };
}

/** Keeps `columns`, read for the index a unique failure names, with its error. */
export function withIndexColumns(error: unknown, columns: string[]): void {
  if (isObject(error)) indexColumns.set(error, columns);
}

/**
 * The messages that repeat a value the statement sent, each with the part that holds it: a
 * duplicate's entry, and a value a column couldn't take, which MySQL names `'seats'` and MariaDB
 * `` `db`.`tickets`.`seats` ``. The value is the user's, so it's filtered, scanned from its quotes
 * to the text the server writes after it.
 */
const valueMessages: readonly (readonly [number, string, string])[] = [
  [1062, "Duplicate entry '", "' for key '"],
  [1292, "value: '", "' for column "],
  [1366, "value: '", "' for column "],
];

/** `message` with the value it repeats filtered, when it's one of `valueMessages`. */
function withoutValue(errno: unknown, message: string): string {
  for (const [number, before, after] of valueMessages) {
    if (number !== errno) continue;
    const start = message.indexOf(before);
    const end = message.lastIndexOf(after);
    if (start === -1 || end < start + before.length) return message;
    return `${message.slice(0, start + before.length)}[FILTERED]${message.slice(end)}`;
  }
  return message;
}

/**
 * `error` without what MySQL and mysql2 wrote of the statement's values: its `sql`, which mysql2
 * writes with every value in it, and a value repeated in its message, so neither reaches a log
 * through an error's `cause` or `onQuery`.
 */
export function withoutValues(error: unknown): unknown {
  if (!isObject(error) || !("errno" in error)) return error;
  const failed = error as MysqlError & { sql?: unknown };
  delete failed.sql;
  for (const field of ["message", "sqlMessage", "stack"] as const) {
    const value = text(failed[field]);
    if (value !== undefined) failed[field] = withoutValue(failed.errno, value);
  }
  return error;
}

/** A backticked name in a message: `` `db`.`posts` ``'s last part, `posts`. */
const lastName = (quoted: string) => quoted.split("`.`").at(-1)!.replaceAll("`", "");

/** A foreign-key failure's table and columns: `` (`db`.`posts`, CONSTRAINT `…` FOREIGN KEY (`user_id`) … ``. */
function foreignKeyOf(message: string): Pick<ConstraintFailure, "table" | "columns"> {
  const match = /fails \((`[^)]*?`), CONSTRAINT `[^`]*` FOREIGN KEY \(([^)]*)\)/.exec(message);
  if (match === null) return { table: undefined, columns: [] };
  const columns = match[2]!.split(",").map((column) => column.trim().replaceAll("`", ""));
  return { table: lastName(match[1]!), columns };
}

/** A not-null failure's column: `Column 'email' cannot be null`, `Field 'email' doesn't have a default value`. */
function notNullColumns(message: string): string[] {
  const column = /^(?:Column|Field) '([^']+)'/.exec(message)?.[1];
  return column === undefined ? [] : [column];
}

/** What a MySQL constraint failure says failed. Any other error, undefined. */
export function constraintFailure(error: unknown): ConstraintFailure | undefined {
  const { errno, message } = fields(error);
  const kind = typeof errno === "number" ? kinds[errno] : undefined;
  if (kind === undefined) return undefined;
  const said = text(message) ?? "";
  if (kind === "foreignKey") return { kind, ...foreignKeyOf(said) };
  if (kind === "notNull") return { kind, table: undefined, columns: notNullColumns(said) };
  if (kind === "check") return { kind, table: undefined, columns: [] };
  const index = uniqueIndexOf(error);
  const columns = isObject(error) ? (indexColumns.get(error) ?? []) : [];
  return { kind, table: index?.table, columns };
}

/** The table MySQL's "Table 'db.posts' doesn't exist" names. Any other error, undefined. */
export function missingTable(error: unknown): string | undefined {
  const { errno, message } = fields(error);
  if (errno !== 1146) return undefined;
  const named = /^Table '(.+)' doesn't exist/.exec(text(message) ?? "")?.[1];
  return named?.slice(named.indexOf(".") + 1);
}
