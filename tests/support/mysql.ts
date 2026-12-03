// A MySQL database of its own for one of the MySQL adapter's test files, on the server MYSQL_URL names.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createPool, type Pool } from "mysql2/promise";

/** The server the MySQL projects run against. */
function serverUrl(): string {
  const url = process.env["MYSQL_URL"];
  if (url === undefined) throw new Error("The MySQL projects need MYSQL_URL");
  return url;
}

/** Each statement of a fixture file, split where a line ends one. */
export function statementsOf(file: URL): string[] {
  return readFileSync(file, "utf8")
    .split(/;\s*\n/)
    .map((statement) => statement.trim())
    .filter((statement) => statement.replace(/^--.*$/gm, "").trim() !== "");
}

export interface MysqlDatabase {
  /** A connection string to it. */
  url: string;
  /** A Pool on it, for the test's own reads, as an app's own Pool. */
  pool: Pool;
  dispose(): Promise<void>;
}

/** Creates a database with `schema`'s tables. Dispose in `afterAll`. */
export async function openMysqlDatabase(schema: readonly URL[]): Promise<MysqlDatabase> {
  const name = `arbor_${randomUUID().replaceAll("-", "")}`;
  const admin = createPool({ uri: serverUrl(), connectionLimit: 1 });
  await admin.query(`CREATE DATABASE ${name} CHARACTER SET utf8mb4`);
  const url = new URL(serverUrl());
  url.pathname = `/${name}`;
  const pool = createPool({ uri: url.toString() });
  for (const file of schema) {
    for (const statement of statementsOf(file)) await pool.query(statement);
  }
  return {
    url: url.toString(),
    pool,
    async dispose() {
      await pool.end();
      await admin.query(`DROP DATABASE ${name}`);
      await admin.end();
    },
  };
}
