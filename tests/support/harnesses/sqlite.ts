// The conformance suite's SQLite harness: a temporary file per test file, opened by the /sqlite entry on node:sqlite.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AnyDatabase } from "../../../packages/arbor/src/database.ts";
import { DatabaseExecutor } from "../../../packages/arbor/src/executor.ts";
import { sqliteAdapter } from "../../../packages/arbor/src/adapters/sqlite/adapter.ts";
import { SqliteDriver } from "../../../packages/arbor/src/adapters/sqlite/driver.ts";
import { connect } from "../../../packages/arbor/src/adapters/sqlite/index.ts";
import { sqliteParts } from "../../../packages/arbor/src/adapters/sqlite/database.ts";
import type { ConnectOptions, Harness, SchemaName } from "../harness.ts";

const sqlite = (name: string) => new URL(`../../fixtures/sqlite/${name}.sql`, import.meta.url);
// The same SQLite schemas D1's harness applies.
const fixture = [
  new URL("../../fixtures/migrations/db/0001_schema.sql", import.meta.url),
  sqlite("conformance"),
];

/** Each schema's SQLite migrations, applied in order. */
const schemas: Record<SchemaName, readonly URL[]> = {
  fixture,
  "generated-ids": [sqlite("generated-ids")],
  paginated: [...fixture, sqlite("paginated")],
  uuids: [sqlite("uuids")],
};

/** A seed's value as SQLite binds it: node:sqlite takes no booleans. */
const seedValue = (value: unknown) => (typeof value === "boolean" ? Number(value) : value);

export async function openSqliteHarness(schema: SchemaName): Promise<Harness> {
  const folder = mkdtempSync(join(tmpdir(), "arbor-sqlite-"));
  const path = join(folder, "conformance.sqlite3");
  // The harness's own connection, for seeding and reading back, beside the library's.
  const own = new DatabaseSync(path);
  for (const file of schemas[schema]) own.exec(readFileSync(file, "utf8"));
  return {
    adapter: "sqlite",
    // Typed here: tsrs drops the context of a destructured parameter with a default
    // (oxc-project/tsrs#1019). Drop the annotation once tsrs has microsoft/TypeScript#65556.
    connect({ onQuery, cache, driver }: ConnectOptions = {}) {
      if (driver === undefined) return connect(path, { onQuery, cache });
      const wrapped = driver(new SqliteDriver(connect(path)[sqliteParts].handle));
      return new AnyDatabase(new DatabaseExecutor(sqliteAdapter, wrapped, onQuery, cache));
    },
    asSent: (sql) => sql,
    async exec(sql, params = []) {
      const statement = own.prepare(sql);
      return statement.all(...(params.map(seedValue) as never[])) as Record<string, unknown>[];
    },
    async reset(...tables) {
      for (const table of tables) own.exec(`DELETE FROM "${table}"`);
    },
    async dispose() {
      own.close();
      rmSync(folder, { recursive: true, force: true });
    },
  };
}
