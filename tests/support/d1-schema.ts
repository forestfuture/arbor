// Reads a schema the way `arbor schema` reads a local D1, on a Miniflare D1 that a test file shares: the database emptied, the test's SQL applied, then read.
import { afterAll } from "vite-plus/test";
import type { SchemaResult } from "../../packages/arbor/cli/for-adapters.ts";
import { queryOn, schemaOn } from "../../packages/arbor/cli/adapters/d1/schema.ts";
import type { TestDatabase } from "./d1.ts";
import { startMiniflare } from "./miniflare.ts";
import { statementsOf } from "./sql-statements.ts";

/** Drops every view and table the test's SQL made, the shadow tables with their virtual tables. */
async function emptied(db: TestDatabase): Promise<void> {
  const { results } = await db
    .prepare(
      "SELECT type, name FROM sqlite_master WHERE type IN ('view', 'table') AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY type = 'table', sql LIKE 'CREATE VIRTUAL%' DESC",
    )
    .all<{ type: string; name: string }>();
  for (const { type, name } of results) {
    const quoted = `"${name.replaceAll('"', '""')}"`;
    await db.prepare(`DROP ${type.toUpperCase()} IF EXISTS ${quoted}`).run();
  }
}

/**
 * A reader for one test file, on its own Miniflare D1, disposed of when the file finishes: each
 * read applies `sql` (each string a migration) to the emptied database and reads it back.
 */
export function d1SchemaReader(): (
  sql: readonly string[],
  migrationsTable?: string,
) => Promise<SchemaResult> {
  const mf = startMiniflare({ d1: { DB: "DB" } });
  afterAll(() => mf.dispose());
  return async (sql, migrationsTable) => {
    const db = await mf.getD1Database("DB");
    await db.prepare("PRAGMA foreign_keys = OFF").run();
    await emptied(db);
    for (const statement of sql.flatMap(statementsOf)) await db.prepare(statement).run();
    return schemaOn(queryOn(db), migrationsTable);
  };
}
