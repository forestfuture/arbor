// The `Database` that `connect` returns: a SQLite file the library opens with either driver, kept one per file per driver, or an open handle the app passes.
import {
  AnyDatabase,
  type CacheOptions,
  DatabaseExecutor,
  type QueryEvent as AnyQueryEvent,
  type QueryListener as AnyQueryListener,
} from "@forestfuture/arbor/adapter";
import { sqliteAdapter } from "./adapter.ts";
import { SqliteDriver, type SqliteMeta } from "./driver.ts";
import {
  type BetterSqlite3Database,
  asHandle,
  isBetterSqlite3,
  openBetterSqlite3,
} from "./better-sqlite3.ts";
import {
  checkRuntime,
  checkVersion,
  openNodeSqlite,
  pathOf,
  pathOfHandle,
  type SqliteDriverName,
  type SqliteHandle,
} from "./handle.ts";

/** What `onQuery` hears about a statement: its Model, SQL, bound values, timing, and SQLite's `meta`. */
export type QueryEvent = AnyQueryEvent<SqliteMeta>;

/** Hears each statement's `QueryEvent`, with SQLite's `meta`. */
export type QueryListener = AnyQueryListener<SqliteMeta>;

export interface ConnectOptions {
  /** Called once for every statement sent to SQLite, with SQLite's `meta`. */
  onQuery?: QueryListener;
  /**
   * Inside a `withDatabase` call, a read identical to one already sent there is answered from
   * memory, until a write; `cache: { request: false }` turns that off.
   */
  cache?: CacheOptions;
  /** The driver that opens a path: node:sqlite, built in (the default), or better-sqlite3. */
  driver?: SqliteDriverName;
}

/** @internal The library's key for a SQLite Database's open handle and the file it's on. */
export const sqliteParts = Symbol("sqliteParts");

/**
 * The files the library has opened, one handle each per driver for the life of the process: every
 * Database on a file with that driver, and the binding's own, share it. A database in memory is
 * never shared.
 */
const opened: Record<SqliteDriverName, Map<string, SqliteHandle>> = {
  "node:sqlite": new Map(),
  "better-sqlite3": new Map(),
};

/** The handle on `source` with `driver`: the one already open on its file, or a new one. */
export function handleOn(source: string, driver: SqliteDriverName = "node:sqlite"): SqliteHandle {
  checkRuntime();
  const path = pathOf(source, driver);
  const open = () =>
    driver === "better-sqlite3" ? openBetterSqlite3(source, path) : openNodeSqlite(source);
  if (path === undefined) return open();
  let handle = opened[driver].get(path);
  if (handle === undefined) {
    handle = open();
    opened[driver].set(path, handle);
  }
  return handle;
}

/**
 * Where a Database's SQLite is: a path, `:memory:`, a `file:` URL (node:sqlite only), or a
 * database the app opened, node:sqlite's or better-sqlite3's.
 */
export type SqliteSource = string | SqliteHandle | BetterSqlite3Database;

/** The handle on `source` and the file it's on: a path opened with `driver`, or the app's own. */
function partsOf(
  source: SqliteSource,
  driver: SqliteDriverName | undefined,
): { handle: SqliteHandle; path: string | undefined } {
  if (typeof source === "string") {
    return { handle: handleOn(source, driver), path: pathOf(source, driver) };
  }
  checkRuntime();
  const handle = isBetterSqlite3(source) ? asHandle(source) : source;
  checkVersion(handle);
  return { handle, path: pathOfHandle(handle) };
}

/**
 * A handle on a SQLite database; every query goes through it. `db.batch` writes in one
 * transaction, sent with no await in between, so no other query joins it.
 */
export class Database extends AnyDatabase {
  readonly #handle: SqliteHandle;
  readonly #path: string | undefined;

  constructor(source: SqliteSource, options: ConnectOptions = {}) {
    const { onQuery, cache, driver } = options;
    const { handle, path } = partsOf(source, driver);
    super(new DatabaseExecutor(sqliteAdapter, new SqliteDriver(handle), onQuery, cache));
    this.#handle = handle;
    this.#path = path;
  }

  /** @internal Its handle, and the file it's on to match a Model's binding (none in memory). */
  get [sqliteParts](): { handle: SqliteHandle; path: string | undefined } {
    return { handle: this.#handle, path: this.#path };
  }
}

export function connect(source: SqliteSource, options?: ConnectOptions): Database {
  return new Database(source, options);
}
