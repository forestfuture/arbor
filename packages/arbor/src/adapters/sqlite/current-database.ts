// Which SQLite database a query from a Model's statics uses: the request's opened from its binding's file, or the binding's own, from the process's environment variable.
import { AnyDatabase, DatabaseExecutor, DatabaseLookup } from "@forestfuture/arbor/adapter";
import { sqliteAdapter } from "./adapter.ts";
import { handleOn, sqliteParts, type Database } from "./database.ts";
import { SqliteDriver } from "./driver.ts";
import { pathOf, type SqliteDriverName } from "./handle.ts";

/**
 * SQLite's lookup: a binding's value is a path, keyed by the file it names, so a request database
 * opened from the same file, by path or handle, with either driver, serves. One in memory is kept by
 * its value. A binding's own opens with the driver its schema names.
 */
class SqliteLookup extends DatabaseLookup<string> {
  protected readonly connectHint = 'connect("storage/development.sqlite3")';
  readonly #driver: SqliteDriverName;

  constructor(driver: SqliteDriverName) {
    super();
    this.#driver = driver;
  }

  protected loadWorkers() {
    return import("cloudflare:workers");
  }

  protected keyOf(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    return pathOf(value, this.#driver) ?? value;
  }

  protected keyOfDatabase(db: AnyDatabase): string | undefined {
    return sqliteParts in db ? (db as Database)[sqliteParts].path : undefined;
  }

  protected open(value: unknown): AnyDatabase {
    const handle = handleOn(value as string, this.#driver);
    return new AnyDatabase(new DatabaseExecutor(sqliteAdapter, new SqliteDriver(handle)));
  }

  protected notInWorkerMessage(binding: string): string {
    return `The binding ${binding} isn't in this Worker's env as a path to a SQLite file`;
  }
}

/** One lookup per driver, each keeping its bindings' own Databases. */
const lookups: Record<SqliteDriverName, SqliteLookup> = {
  "node:sqlite": new SqliteLookup("node:sqlite"),
  "better-sqlite3": new SqliteLookup("better-sqlite3"),
};

/** The lookup for bindings whose schema names `driver`. */
export const sqliteLookup = (driver: SqliteDriverName): SqliteLookup => lookups[driver];
