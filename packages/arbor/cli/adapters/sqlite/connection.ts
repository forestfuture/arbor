// The command's own connection to a /sqlite database's file, always through node:sqlite: loaded when first opened, so a Node without it gets the plugin's message instead of a failed import.
import type { DatabaseSync } from "node:sqlite";
import type { SqliteQuery } from "@forestfuture/arbor/cli";

/** node:sqlite, which `unsupported()` has checked is there before the plugin runs. */
function nodeSqlite(): typeof import("node:sqlite") {
  return process.getBuiltinModule("node:sqlite");
}

/**
 * The file at `path`, open as the library opens one: waiting up to 5 seconds for another
 * process's lock, in WAL mode, with its foreign keys checked; SQLite creates it when it's missing.
 * Read-only, it must be there already, and it's left as it is: its journal mode unchanged.
 */
export function openFile(path: string, { readOnly = false } = {}): DatabaseSync {
  const database = new (nodeSqlite().DatabaseSync)(path, { readOnly });
  try {
    database.exec("PRAGMA busy_timeout = 5000");
    if (!readOnly) {
      database.exec("PRAGMA journal_mode = WAL");
      database.exec("PRAGMA foreign_keys = ON");
    }
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

/** The connection's statements, as the core's readers send them. */
export function queryOn(database: DatabaseSync): SqliteQuery {
  return async (sql, ...values) =>
    database.prepare(sql).all(...(values as never[])) as Record<string, unknown>[];
}
