// A SQLite file of its own for one of the /sqlite entry's test files or the conformance harness, in a temporary folder, with its schema applied; process.versions stubbed, for the Node.js versions the entry refuses; and an arbor.jsonc entry for the command, with what it prints on a Node /sqlite refuses. node:sqlite loads only when a file is opened, so the D1 command's tests can import this on a Node without it (#719).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

export interface SqliteFile {
  /** The folder it's in, removed by `dispose`. */
  folder: string;
  /** Its absolute path. */
  path: string;
  /** The test's own connection to it, beside the library's. */
  own: DatabaseSync;
  dispose(): void;
}

/** A /sqlite database's entry in `arbor.jsonc`, as `arbor init --adapter sqlite` writes it. */
export const sqliteEntry = { adapter: "sqlite", path: "storage/development.sqlite3" };

/** What the command prints on Node 22.22 (`withProcessVersions({ node: "22.22.0" }, …)`), whose node:sqlite /sqlite's plugin refuses (#695). */
export const sqliteRefusal =
  "The SQLite adapter needs Node 24.16 or later (26.1 on Node 26), for node:sqlite (this is Node 22.22.0)";

/** A users table, as the tests' Models read it. */
export const usersTable =
  "CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, age INTEGER)";

/** Creates a file in a new temporary folder, with `schema` applied. Dispose in `afterAll`. */
export function openSqliteFile(schema = usersTable): SqliteFile {
  const folder = mkdtempSync(join(tmpdir(), "arbor-sqlite-"));
  const path = join(folder, "test.sqlite3");
  const own = new (process.getBuiltinModule("node:sqlite").DatabaseSync)(path);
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

/**
 * Runs `body` as if on another runtime: `process.versions` with `versions` in place of its own,
 * such as `{ node: "22.22.0" }`, or `{ bun: "1.4.5" }` for Bun. Puts the real ones back after,
 * once its promise settles when it returns one.
 */
export function withProcessVersions<T>(versions: Record<string, string>, body: () => T): T {
  const real = Object.getOwnPropertyDescriptor(process, "versions")!;
  const restore = () => Object.defineProperty(process, "versions", real);
  Object.defineProperty(process, "versions", {
    ...real,
    value: { ...process.versions, ...versions },
  });
  let result: T;
  try {
    result = body();
  } catch (error) {
    restore();
    throw error;
  }
  if (!(result instanceof Promise)) {
    restore();
    return result;
  }
  return result.finally(restore) as T;
}
