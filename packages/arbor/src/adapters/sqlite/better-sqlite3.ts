// The better-sqlite3 driver: loading the package only when a driver names it, opening a file with it, and filling the /sqlite entry's handle interface from its `Database`.
import { ArborError } from "@forestfuture/arbor";
import {
  builtin,
  realPath,
  withFileSettings,
  type SqliteHandle,
  type SqliteStatement,
} from "./handle.ts";

/**
 * A better-sqlite3 prepared statement, as the library calls it.
 * @unnamed
 */
interface BetterSqlite3Statement {
  /** Whether it returns rows: `all` throws on one that doesn't. */
  readonly reader: boolean;
  all(...params: unknown[]): unknown[];
  run(...params: unknown[]): unknown;
  /** Reads integers as `bigint`, so none above 2^53 is rounded. */
  safeIntegers(enabled?: boolean): unknown;
  /** Reads each row as a list of its cells, in the order `columns` names them. */
  raw(enabled?: boolean): unknown;
  columns(): readonly { readonly name: string }[];
}

/** An open better-sqlite3 `Database`, as the library calls it. */
export interface BetterSqlite3Database {
  prepare(sql: string): BetterSqlite3Statement;
  exec(sql: string): unknown;
  pragma(source: string, options?: { simple?: boolean }): unknown;
  /** Whether a transaction is open. */
  readonly inTransaction: boolean;
  /** The path or `:memory:` it was opened with, as given. */
  readonly name: string;
  /** Whether it's in memory. */
  readonly memory: boolean;
}

/** Whether `handle` is a better-sqlite3 `Database`, which node:sqlite's has no `pragma` of. */
export function isBetterSqlite3(handle: object): handle is BetterSqlite3Database {
  return typeof (handle as { pragma?: unknown }).pragma === "function";
}

/** better-sqlite3's `Database` class, loaded from the app's install the first time it's named. */
function databaseClass(): new (path: string) => BetterSqlite3Database {
  const nodeModule = builtin<{ createRequire(from: string): (id: string) => unknown }>(
    "node:module",
  );
  // Resolved from the library's own folder, where a package manager links an app's peer, or else
  // from the working directory, the app's.
  const from =
    (import.meta as { url?: string }).url ??
    builtin<{ resolve(path: string): string }>("node:path").resolve("package.json");
  try {
    return nodeModule.createRequire(from)("better-sqlite3") as new (
      path: string,
    ) => BetterSqlite3Database;
  } catch (error) {
    if ((error as { code?: unknown }).code !== "MODULE_NOT_FOUND") throw error;
    throw new ArborError(
      "The better-sqlite3 driver isn't installed; add it with `npm install better-sqlite3`",
    );
  }
}

/** Opens `source`, a path or `:memory:` whose file is `file`, with better-sqlite3. */
export function openBetterSqlite3(source: string, file: string | undefined): SqliteHandle {
  const Database = databaseClass();
  return withFileSettings(asHandle(new Database(source), file));
}

/** A statement shaped as the driver calls one: `all` runs a statement that returns no rows. */
function statementOf(statement: BetterSqlite3Statement): SqliteStatement {
  return {
    all: (...params) =>
      statement.reader ? rowsOf(statement, params) : (statement.run(...params), []),
    run: (...params) => statement.run(...params),
    setReadBigInts: (enabled) => statement.safeIntegers(enabled),
  };
}

/**
 * The rows `statement` reads. better-sqlite3's own rows drop a column named `__proto__`, so a
 * statement with one reads its cells raw and pairs them with their columns' names; any other
 * keeps better-sqlite3's rows, which are faster to make.
 */
function rowsOf(statement: BetterSqlite3Statement, params: unknown[]): Record<string, unknown>[] {
  const names = statement.columns().map(({ name }) => name);
  if (!names.includes("__proto__")) return statement.all(...params) as Record<string, unknown>[];
  statement.raw(true);
  return (statement.all(...params) as unknown[][]).map((cells) =>
    Object.fromEntries(names.map((name, index) => [name, cells[index]])),
  );
}

/** `db` shaped as the /sqlite entry's handle, on `file` (by default the one its `name` names). */
export function asHandle(
  db: BetterSqlite3Database,
  file = db.memory ? undefined : realPath(db.name),
): SqliteHandle {
  return {
    prepare: (sql) => statementOf(db.prepare(sql)),
    exec: (sql) => void db.exec(sql),
    get isTransaction() {
      return db.inTransaction;
    },
    location: () => file ?? null,
  };
}
