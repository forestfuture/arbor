// The conformance suite's MySQL and MariaDB harness: a database of its own per file, on the server MYSQL_URL or MARIADB_URL names.
import { mysqlAdapter } from "../../../packages/arbor/src/adapters/mysql/adapter.ts";
import { PoolConnections } from "../../../packages/arbor/src/adapters/mysql/connections.ts";
import { MysqlDriver } from "../../../packages/arbor/src/adapters/mysql/driver.ts";
import { connect } from "../../../packages/arbor/src/adapters/mysql/index.ts";
import type { Pool } from "../../../packages/arbor/src/adapters/mysql/mysql2.ts";
import type { TypeCast } from "../../../packages/arbor/src/adapters/mysql/mysql2.ts";
import { typeCast } from "../../../packages/arbor/src/adapters/mysql/type-cast.ts";
import { AnyDatabase } from "../../../packages/arbor/src/database.ts";
import { DatabaseExecutor } from "../../../packages/arbor/src/executor.ts";
import type { ConnectOptions, Harness, SchemaName } from "../harness.ts";
import { openMysqlDatabase } from "../mysql.ts";
import { createConnection } from "mysql2/promise";

const mysql = (name: string) => new URL(`../../fixtures/mysql/${name}.sql`, import.meta.url);
const fixture = [mysql("fixture"), mysql("conformance")];

/** Each schema's MySQL migrations, applied in order. */
const schemas: Record<SchemaName, readonly URL[]> = {
  fixture,
  empty: [],
  "generated-ids": [mysql("generated-ids")],
  paginated: [...fixture, mysql("paginated")],
  uuids: [mysql("uuids")],
};

/** Double-quoted names as MySQL's backticked ones, leaving quoted text alone. */
function backticked(sql: string): string {
  let isQuoted = false;
  let out = "";
  for (const char of sql) {
    if (char === "'") isQuoted = !isQuoted;
    out += char === '"' && !isQuoted ? "`" : char;
  }
  return out;
}

/** ISO text, as a test writes a time: `2026-01-02T03:04:05.000Z`. */
const isoTime = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d(?:\.\d+)?)Z$/;

/** A time a test seeds as MySQL takes it, zoneless in UTC: MySQL refuses a zone in a DATETIME's text. */
const zoneless = (value: unknown) =>
  typeof value === "string" ? value.replace(isoTime, "$1 $2") : value;

/** `sql` with each time it writes in ISO text written zoneless. */
const zonelessTimes = (sql: string) =>
  sql.replace(/'(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d(?:\.\d+)?)Z'/g, "'$1 $2'");

/** Reads a test's rows as the adapter reads them, but a DATETIME as ISO text, as Postgres's harness reads one. */
const rawTypeCast: TypeCast = (field, next) => {
  if (field.type !== "DATETIME" && field.type !== "TIMESTAMP") return typeCast(field, next);
  const text = field.string();
  return text === null ? null : new Date(`${text.replace(" ", "T")}Z`).toISOString();
};

/** Each adapter name the harness opens, and the variable naming its server. */
const servers = { mysql: "MYSQL_URL", mariadb: "MARIADB_URL" } as const;

export async function openMysqlHarness(
  schema: SchemaName,
  adapter: keyof typeof servers,
): Promise<Harness> {
  const opened = await openMysqlDatabase(schemas[schema], servers[adapter]);
  const pool = opened.pool as unknown as Pool;
  // The test's own statements, on a connection of their own, where a key of 0 written by hand
  // stays 0, as on the other databases: MySQL's AUTO_INCREMENT would make a new key for it.
  const seeding = await createConnection({ uri: opened.url });
  await seeding.query("SET SESSION sql_mode = CONCAT(@@sql_mode, ',NO_AUTO_VALUE_ON_ZERO')");
  return {
    adapter,
    // Typed here: tsrs drops the context of a destructured parameter with a default
    // (oxc-project/tsrs#1019). Drop the annotation once tsrs has microsoft/TypeScript#65556.
    connect({ onQuery, cache, driver }: ConnectOptions = {}) {
      if (driver === undefined) return connect(pool, { onQuery, cache });
      const inner = new MysqlDriver(new PoolConnections(pool));
      // A test's wrapper sends through the driver, which still finds the server's writer.
      const own = { writer: () => inner.writer(), ...driver(inner) };
      return new AnyDatabase(new DatabaseExecutor(mysqlAdapter, own, onQuery, cache));
    },
    asSent: backticked,
    async exec(sql, params = []) {
      const [rows] = await seeding.query({
        sql: zonelessTimes(backticked(sql)),
        values: params.map(zoneless),
        typeCast: rawTypeCast,
      });
      return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
    },
    async reset(...tables) {
      // In order, as D1's harness deletes: TRUNCATE refuses a table another references. Each
      // table's next key goes back past its rows, to 1 when it has none.
      for (const table of tables) {
        await seeding.query(`DELETE FROM \`${table}\``);
        await seeding.query(`ALTER TABLE \`${table}\` AUTO_INCREMENT = 1`);
      }
    },
    async dispose() {
      await seeding.end();
      await opened.dispose();
    },
  };
}
