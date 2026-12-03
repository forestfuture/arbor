import { existsSync, symlinkSync } from "node:fs";
import { join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, describe, expect, test, vi } from "vite-plus/test";
import { Model, NoDatabase, withDatabase } from "../../../packages/arbor/src/index.ts";
import { connect, sqlite } from "../../../packages/arbor/src/adapters/sqlite/index.ts";
import { scratchDirs } from "../../support/scratch.ts";
import { withProcessVersions, openSqliteFile, usersTable } from "../../support/sqlite.ts";

/** A binding of this file's own, set per test. */
const BINDING = "STATICS_SQLITE_PATH";

abstract class SqliteRecord extends Model {
  static override schema = { adapter: sqlite({ binding: BINDING }), tables: {} };
}

class User extends SqliteRecord.define({
  id: { type: "integer", null: false },
  email: { type: "string", null: false },
}) {
  static override table = "users";
}

/** The SQL a Database sends, as its `onQuery` hears it. */
function listened(): { sent: string[]; onQuery: (event: { sql: string }) => void } {
  const sent: string[] = [];
  return { sent, onQuery: (event) => sent.push(event.sql) };
}

const file = openSqliteFile();
const scratch = scratchDirs();
afterAll(() => file.dispose());
afterEach(() => void vi.unstubAllEnvs());

// Outside a Worker, a Model's binding is the process's environment variable of that name (#692).
describe("a Model's statics on /sqlite", () => {
  test("with the binding's variable set to a path, statics use that file with no withDatabase", async () => {
    vi.stubEnv(BINDING, file.path);

    const jane = await User.create({ email: "jane@example.com" });

    expect(file.own.prepare("SELECT email FROM users WHERE id = ?").get(jane.id)).toEqual({
      email: "jane@example.com",
    });
  });

  test("a path relative to the working directory names the same file", async () => {
    vi.stubEnv(BINDING, relative(process.cwd(), file.path));
    const { sent, onQuery } = listened();

    await withDatabase(connect(file.path, { onQuery }), () => User.count());

    expect(sent).toHaveLength(1);
  });

  test("a request database on the file, opened from a handle, serves", async () => {
    vi.stubEnv(BINDING, file.path);
    const handle = new DatabaseSync(file.path);
    const { sent, onQuery } = listened();

    await withDatabase(connect(handle, { onQuery }), () => User.count());

    expect(sent).toHaveLength(1);
    handle.close();
  });

  test("a relative file: URL names the file in the working directory", async () => {
    const path = join(scratch("sqlite-url-"), "test.sqlite3");
    const handle = new DatabaseSync(path);
    handle.exec(usersTable);
    vi.stubEnv(BINDING, `file:${relative(process.cwd(), path)}`);
    const { sent, onQuery } = listened();

    await withDatabase(connect(handle, { onQuery }), () => User.count());

    expect(sent).toHaveLength(1);
    handle.close();
  });

  test("a path through a link names the file it links to", async () => {
    const link = join(file.folder, "link.sqlite3");
    symlinkSync(file.path, link);
    vi.stubEnv(BINDING, link);
    const handle = new DatabaseSync(file.path);
    const { sent, onQuery } = listened();

    await withDatabase(connect(handle, { onQuery }), () => User.count());

    expect(sent).toHaveLength(1);
    handle.close();
  });

  test("a request database on another file doesn't: the binding's own serves", async () => {
    vi.stubEnv(BINDING, file.path);
    const other = join(file.folder, "other.sqlite3");
    new DatabaseSync(other).exec(usersTable);
    const { sent, onQuery } = listened();

    await withDatabase(connect(other, { onQuery }), () => User.count());

    expect(sent).toEqual([]);
  });

  test("a request database in memory never matches the binding", async () => {
    vi.stubEnv(BINDING, ":memory:");
    const { sent, onQuery } = listened();

    await withDatabase(connect(":memory:", { onQuery }), () =>
      expect(User.count()).rejects.toThrow(/no such table/),
    );

    expect(sent).toEqual([]);
  });

  test("with the variable unset and no request database, throw NoDatabase naming it", async () => {
    vi.stubEnv(BINDING, undefined);

    await expect(User.count()).rejects.toThrow(
      new NoDatabase(
        `${BINDING} isn't set in this process's environment; set it, or wrap the code in ` +
          'withDatabase(connect("storage/development.sqlite3"), …)',
      ),
    );
  });

  // node:sqlite on an older Node.js cuts a text value at its first NUL when it reads it (#695).
  test("on Node.js 22, refuse before opening the binding's file, naming the version", async () => {
    const path = join(scratch("statics-node-22-"), "never.sqlite3");
    vi.stubEnv(BINDING, path);

    await expect(withProcessVersions({ node: "22.22.0" }, () => User.count())).rejects.toThrow(
      "The /sqlite entry needs Node.js 24.16 or later (26.1 on Node 26), or Bun (this is Node 22.22.0)",
    );
    expect(existsSync(path)).toBe(false);
  });
});
