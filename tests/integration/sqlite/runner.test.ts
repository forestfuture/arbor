import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vite-plus/test";
import { migrationTarget } from "../../../packages/arbor/cli/adapters/sqlite/runner.ts";
import { runMigrations } from "../../../packages/arbor/cli/project/migration-runner.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();

const files = [
  { file: "1_users.sql", version: "1", sql: "CREATE TABLE users (id INTEGER PRIMARY KEY);" },
  { file: "2_posts.sql", version: "2", sql: "CREATE TABLE posts (id INTEGER PRIMARY KEY);" },
];

// Another run applies 1_users.sql after this one read the versions and before its transaction
// starts, as when this run waited for the other's write lock.
test("skips a migration another run applied after this one read the versions", async () => {
  const path = join(scratch("sqlite-runner-", true), "app.sqlite3");
  const database = new DatabaseSync(path);
  const other = new DatabaseSync(path);
  const target = migrationTarget(database, "schema_migrations");
  let raced = false;
  const said: string[] = [];

  const code = await runMigrations(
    {
      ...target,
      async transaction(body) {
        if (!raced) {
          raced = true;
          other.exec("CREATE TABLE users (id INTEGER PRIMARY KEY)");
          other.exec("INSERT INTO schema_migrations (version) VALUES ('1')");
        }
        await target.transaction(body);
      },
    },
    files,
    (line) => said.push(line),
  );
  const versions = other.prepare("SELECT version FROM schema_migrations ORDER BY version").all();
  database.close();
  other.close();

  expect([code, said]).toEqual([0, ["Applied 2_posts.sql"]]);
  expect(versions.map((row) => row.version)).toEqual(["1", "2"]);
});
