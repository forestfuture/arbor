// A MySQL or MariaDB database of its own for one of the MySQL adapter's test files, on the server MYSQL_URL or MARIADB_URL names.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createPool, type Pool } from "mysql2/promise";
import { expect } from "vite-plus/test";

/** The servers the MySQL projects run against, by the variable that names each. */
export type MysqlServer = "MYSQL_URL" | "MARIADB_URL";

/**
 * The server `integration:mysql` runs against: MySQL's when MYSQL_URL names one, and otherwise
 * MariaDB's, as CI's MariaDB jobs set only MARIADB_URL.
 */
export function integrationServer(): MysqlServer {
  return (process.env["MYSQL_URL"] ?? "") === "" ? "MARIADB_URL" : "MYSQL_URL";
}

/** The connection string `server` names. */
export function serverUrl(server: MysqlServer = integrationServer()): string {
  const url = process.env[server];
  if (url === undefined || url === "") throw new Error(`This MySQL project needs ${server}`);
  return url;
}

/**
 * MySQL's fixture SQL as MariaDB takes it: MariaDB has no `utf8mb4_0900_bin`, and its binary
 * collation with no padding is `utf8mb4_nopad_bin`.
 */
const forMariadb = (sql: string) => sql.replaceAll("utf8mb4_0900_bin", "utf8mb4_nopad_bin");

/** Each statement of a fixture file, split where a line ends one. */
function statementsOf(file: URL, server: MysqlServer): string[] {
  const sql = readFileSync(file, "utf8");
  return (server === "MARIADB_URL" ? forMariadb(sql) : sql)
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

/** Creates a database with `schema`'s tables on `server`. Dispose in `afterAll`. */
export async function openMysqlDatabase(
  schema: readonly URL[],
  server: MysqlServer = integrationServer(),
): Promise<MysqlDatabase> {
  const name = `arbor_${randomUUID().replaceAll("-", "")}`;
  const admin = createPool({ uri: serverUrl(server), connectionLimit: 1 });
  await admin.query(`CREATE DATABASE ${name} CHARACTER SET utf8mb4`);
  const url = new URL(serverUrl(server));
  url.pathname = `/${name}`;
  const pool = createPool({ uri: url.toString() });
  for (const file of schema) {
    for (const statement of statementsOf(file, server)) await pool.query(statement);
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

/** A user of a test's own, with a password, on one database. */
export interface MysqlUser {
  /** A connection string to the database as the user. */
  url: string;
  drop(): Promise<unknown>;
}

/**
 * Creates a user with a password and every privilege on `database`. The server hasn't cached its
 * password until it first logs in, so on MySQL that login runs the full `caching_sha2_password`
 * exchange. Drop it in `afterAll`.
 */
export async function userWithPassword(database: MysqlDatabase): Promise<MysqlUser> {
  const name = `arbor_${randomUUID().slice(0, 8)}`;
  const password = randomUUID();
  const schema = new URL(database.url).pathname.slice(1);
  await database.pool.query("CREATE USER ?@'%' IDENTIFIED BY ?", [name, password]);
  await database.pool.query(`GRANT ALL ON \`${schema}\`.* TO ?@'%'`, [name]);
  const url = new URL(database.url);
  url.username = name;
  url.password = password;
  return { url: url.href, drop: () => database.pool.query("DROP USER ?@'%'", [name]) };
}

/**
 * What mysql2 3.26 and later fail a login with when it needs the server's RSA public key without
 * TLS and the connection doesn't opt in: its error's name, code and message, as mysql2 threw it.
 */
export const publicKeyRefusal = {
  name: "Error",
  code: "PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED",
  message: expect.stringMatching(
    /^Server requested authentication using caching_sha2_password, which needs the server's RSA public key\./,
  ),
};
