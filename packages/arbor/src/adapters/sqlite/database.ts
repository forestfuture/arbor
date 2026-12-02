// The `Database` that `connect` returns: a SQLite file the library opens, kept one per file, or an open handle the app passes.
import {
  AnyDatabase,
  type CacheOptions,
  DatabaseExecutor,
  type QueryEvent as AnyQueryEvent,
  type QueryListener as AnyQueryListener,
} from "@forestfuture/arbor/adapter";
import { sqliteAdapter } from "./adapter.ts";
import { SqliteDriver, type SqliteMeta } from "./driver.ts";
import { checkVersion, openFile, pathOf, pathOfHandle, type SqliteHandle } from "./handle.ts";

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
}

/** @internal The library's key for a SQLite Database's open handle and the file it's on. */
export const sqliteParts = Symbol("sqliteParts");

/**
 * The files the library has opened, one handle each for the life of the process: every Database
 * on a file, and the binding's own, share it. A database in memory is never shared.
 */
const opened = new Map<string, SqliteHandle>();

/** The handle on `source`: the one already open on its file, or a new one. */
export function handleOn(source: string): SqliteHandle {
  const path = pathOf(source);
  if (path === undefined) return openFile(source);
  let handle = opened.get(path);
  if (handle === undefined) {
    handle = openFile(source);
    opened.set(path, handle);
  }
  return handle;
}

/** Where a Database's SQLite is: a path, `:memory:`, a `file:` URL, or a handle the app opened. */
export type SqliteSource = string | SqliteHandle;

/**
 * A handle on a SQLite database; every query goes through it. `db.batch` writes in one
 * transaction, sent with no await in between, so no other query joins it.
 */
export class Database extends AnyDatabase {
  readonly #handle: SqliteHandle;
  readonly #path: string | undefined;

  constructor(source: SqliteSource, options: ConnectOptions = {}) {
    const handle = typeof source === "string" ? handleOn(source) : source;
    if (typeof source !== "string") checkVersion(handle);
    const { onQuery, cache } = options;
    super(new DatabaseExecutor(sqliteAdapter, new SqliteDriver(handle), onQuery, cache));
    this.#handle = handle;
    this.#path = typeof source === "string" ? pathOf(source) : pathOfHandle(handle);
  }

  /** @internal Its handle, and the file it's on to match a Model's binding (none in memory). */
  get [sqliteParts](): { handle: SqliteHandle; path: string | undefined } {
    return { handle: this.#handle, path: this.#path };
  }
}

export function connect(source: SqliteSource, options?: ConnectOptions): Database {
  return new Database(source, options);
}
