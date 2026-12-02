// Migrates a test project's local D1s as `wrangler d1 migrations apply --local` does, through the command's own opener, in a fraction of the time: each pending migration and its row in Wrangler's table.
import { openLocalBinding } from "../../packages/arbor/cli/adapters/d1/binding.ts";
import { loadDatabases } from "../../packages/arbor/cli/project/databases.ts";
import { chosenOf, readProject } from "../../packages/arbor/cli/project/snapshot.ts";
import type { Migration } from "../../packages/arbor/cli/project/migrations.ts";
import type { TestDatabase } from "./d1.ts";
import { statementsOf } from "./sql-statements.ts";

/** Wrangler's own record of applied migrations, as it creates it. */
const recordTable = (table: string) =>
  `CREATE TABLE IF NOT EXISTS "${table}" (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)`;

/** Applies the migrations not in `table` yet, each with its row, in one batch each. */
async function applyPending(db: TestDatabase, migrations: readonly Migration[], table: string) {
  await db.prepare(recordTable(table)).run();
  const applied = await db.prepare(`SELECT name FROM "${table}"`).all<{ name: string }>();
  const done = new Set(applied.results.map((row) => row.name));
  for (const { name, sql } of migrations.filter((each) => !done.has(each.name))) {
    const record = db.prepare(`INSERT INTO "${table}" (name) VALUES (?)`).bind(name);
    await db.batch([...statementsOf(sql).map((statement) => db.prepare(statement)), record]);
  }
}

/**
 * Applies each D1 database's pending migrations to its local D1 in `cwd`'s `.wrangler/state`,
 * recorded in its migrations table, as `arbor migrate` would; or only the ones `bindings` names.
 */
export async function migrateLocalD1(cwd: string, ...bindings: string[]): Promise<void> {
  const loaded = await loadDatabases(cwd);
  if (typeof loaded === "string") throw new Error(loaded);
  const project = readProject(loaded, cwd, {});
  if (typeof project === "string") throw new Error(project);
  for (const db of project.databases) {
    const { adapter, database } = db.target;
    if (adapter.name !== "d1") continue;
    if (bindings.length > 0 && !bindings.includes(database.binding)) continue;
    const opened = await openLocalBinding(cwd, chosenOf(db));
    if (typeof opened === "string") throw new Error(opened);
    try {
      const table = database.migrationsTable ?? "d1_migrations";
      await applyPending(opened.binding as TestDatabase, db.migrations ?? [], table);
    } finally {
      await opened.dispose();
    }
  }
}
