// A SQLite file of its own for one of the /sqlite entry's test files or the conformance harness, in a temporary folder, with its schema applied.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface SqliteFile {
  /** The folder it's in, removed by `dispose`. */
  folder: string;
  /** Its absolute path. */
  path: string;
  /** The test's own connection to it, beside the library's. */
  own: DatabaseSync;
  dispose(): void;
}

/** A users table, as the tests' Models read it. */
export const usersTable =
  "CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, age INTEGER)";

/** Creates a file in a new temporary folder, with `schema` applied. Dispose in `afterAll`. */
export function openSqliteFile(schema = usersTable): SqliteFile {
  const folder = mkdtempSync(join(tmpdir(), "arbor-sqlite-"));
  const path = join(folder, "test.sqlite3");
  const own = new DatabaseSync(path);
  own.exec(schema);
  return {
    folder,
    path,
    own,
    dispose() {
      own.close();
      rmSync(folder, { recursive: true, force: true });
    },
  };
}
