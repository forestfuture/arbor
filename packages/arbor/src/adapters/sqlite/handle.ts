// An open SQLite database, as the /sqlite entry uses one: the small interface both drivers fill, how the library opens a file with node:sqlite, and the path a database is matched by.
import { ArborError } from "@forestfuture/arbor";

/** A prepared statement: its rows, read with integers in full, or its run. */
export interface SqliteStatement {
  all(...params: unknown[]): Record<string, unknown>[];
  run(...params: unknown[]): unknown;
  /** Reads integers as `bigint`, so none above 2^53 is rounded. */
  setReadBigInts(enabled: boolean): unknown;
}

/** An open SQLite database: node:sqlite's `DatabaseSync`, or one shaped like it, as better-sqlite3's is made. */
export interface SqliteHandle {
  prepare(sql: string): SqliteStatement;
  exec(sql: string): void;
  /** Whether a transaction is open: node:sqlite from 22.16. */
  readonly isTransaction?: boolean;
  /** The file it opened, or null in memory: node:sqlite from 24 and 22.16. */
  location?(): string | null;
}

/** The oldest SQLite the library's SQL runs on: it needs 3.41's JSON and `unixepoch`. */
const oldestVersion = [3, 41];

/** A Node.js built-in module, loaded when it's first needed, so a Worker never loads it. */
export function builtin<T>(id: string): T {
  const process = (globalThis as { process?: { getBuiltinModule?(id: string): unknown } }).process;
  const loaded = process?.getBuiltinModule?.(id) as T | undefined;
  if (loaded === undefined) {
    throw new ArborError(`The /sqlite entry needs ${id}, from Node.js 22.13 or later, or Bun`);
  }
  return loaded;
}

/** Throws when `handle`'s SQLite is older than the library's SQL needs, naming its version. */
export function checkVersion(handle: SqliteHandle): void {
  const [row] = handle.prepare("SELECT sqlite_version() AS version").all();
  const version = String(row?.["version"]);
  const [major = 0, minor = 0] = version.split(".").map(Number);
  if (major > oldestVersion[0]! || (major === oldestVersion[0] && minor >= oldestVersion[1]!)) {
    return;
  }
  throw new ArborError(
    `SQLite ${version} is older than 3.41, which the /sqlite entry needs; use a newer Node.js or Bun`,
  );
}

/** The driver a SQLite file opens with: node:sqlite, built in, or the better-sqlite3 package. */
export type SqliteDriverName = "node:sqlite" | "better-sqlite3";

/** Opens `source` (a path, `:memory:` or a `file:` URL, as the driver takes it) with node:sqlite. */
export function openNodeSqlite(source: string): SqliteHandle {
  const { DatabaseSync } = builtin<{ DatabaseSync: new (path: string) => SqliteHandle }>(
    "node:sqlite",
  );
  return withFileSettings(new DatabaseSync(source));
}

/**
 * `handle`, on a file the library opened, once checked: waiting up to 5 seconds for another
 * process's lock, in WAL mode so readers don't block the writer, its foreign keys enforced.
 */
export function withFileSettings(handle: SqliteHandle): SqliteHandle {
  checkVersion(handle);
  handle.exec("PRAGMA busy_timeout = 5000");
  handle.exec("PRAGMA journal_mode = WAL");
  handle.exec("PRAGMA foreign_keys = ON");
  return handle;
}

/** What the library needs of node:path, node:fs and node:url, loaded on Node or Bun only. */
interface PathModule {
  resolve(path: string): string;
  dirname(path: string): string;
  basename(path: string): string;
  join(...paths: string[]): string;
}
interface FsModule {
  realpathSync(path: string): string;
}
interface UrlModule {
  fileURLToPath(url: string): string;
}

/** What a path names in memory, where no two databases are the same one. */
const isInMemory = (source: string) => source === ":memory:" || source === "";

/**
 * The file `source` names to `driver`, as SQLite reports a database's: absolute, from the
 * process's working directory, its links followed. Undefined in memory, which never matches another
 * database. better-sqlite3 reads no `file:` URL, so one is refused rather than opened as a file of that name.
 */
export function pathOf(
  source: string,
  driver: SqliteDriverName = "node:sqlite",
): string | undefined {
  if (isInMemory(source)) return undefined;
  if (driver === "better-sqlite3") return realPath(refusingUrl(source));
  const file = fileOf(source);
  if (file === undefined || file.endsWith(":memory:")) return undefined;
  return realFile(file);
}

/** `source`, unless it's a `file:` URL, which better-sqlite3 would open as a file named so. */
function refusingUrl(source: string): string {
  if (!source.startsWith("file:")) return source;
  throw new ArborError(
    `better-sqlite3 opens a path or :memory:, not a file: URL (${source}); give the file's path`,
  );
}

/** The file a path names, absolute from the process's working directory, its links followed. */
export function realPath(name: string): string {
  return realFile(builtin<PathModule>("node:path").resolve(name));
}

/** A `file:` URL's query that opens it in memory, whatever its path. */
const inMemoryQuery = /(?:^|&)(?:mode=memory|vfs=memdb)(?:&|$)/;

/**
 * The file a path or `file:` URL names, or undefined when SQLite opens it in memory or as a
 * temporary file. A URL with no `//` holds a path, relative or not.
 */
function fileOf(source: string): string | undefined {
  const path = builtin<PathModule>("node:path");
  if (!source.startsWith("file:")) return path.resolve(source);
  const [named = "", query = ""] = source.slice("file:".length).split("#")[0]!.split("?");
  if (named === "" || inMemoryQuery.test(query)) return undefined;
  if (named.startsWith("//")) return builtin<UrlModule>("node:url").fileURLToPath(`file:${named}`);
  return path.resolve(decoded(named));
}

/** `text` with its percent escapes decoded, or as it is when one is malformed, as SQLite reads it. */
function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** `file` with its links followed, or its folder's when the file isn't there yet. */
function realFile(file: string): string {
  const path = builtin<PathModule>("node:path");
  const fs = builtin<FsModule>("node:fs");
  for (const real of [
    () => fs.realpathSync(file),
    () => path.join(fs.realpathSync(path.dirname(file)), path.basename(file)),
  ]) {
    try {
      return real();
    } catch {
      // Not there yet: try its folder, or take the path as given.
    }
  }
  return file;
}

/** The file an open handle is on, or undefined in memory: `location()`, or SQLite's own list. */
export function pathOfHandle(handle: SqliteHandle): string | undefined {
  const file =
    typeof handle.location === "function"
      ? handle.location()
      : handle.prepare("PRAGMA database_list").all()[0]?.["file"];
  return typeof file === "string" && file !== "" ? file : undefined;
}
