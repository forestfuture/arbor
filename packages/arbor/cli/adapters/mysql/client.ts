// A mysql2 connection the command opens itself, on a connection string: connected within 10 seconds, in UTF-8 in full, or why it couldn't be.
import type { Connection } from "mysql2/promise";
import { mysql2Driver } from "./drivers.ts";

export type { Connection };

/** A connection to the connection string's database, or the reason it couldn't be opened. */
export async function connected(uri: string): Promise<Connection | string> {
  const mysql = mysql2Driver();
  if (typeof mysql === "string") return mysql;
  try {
    const connection = await mysql.createConnection({
      uri,
      charset: "utf8mb4",
      supportBigNumbers: true,
      connectTimeout: 10_000,
    });
    // An error on an idle connection is the next query's to report.
    connection.on("error", () => {});
    return connection;
  } catch (error) {
    return (error as Error).message;
  }
}

/** Sends one statement and returns its rows. */
export type Query = (
  sql: string,
  values?: readonly unknown[],
) => Promise<Record<string, unknown>[]>;

/** Statements sent on `connection`, each one alone, its values escaped into its text. */
export function queryOn(connection: Connection): Query {
  return async (sql, values) => {
    const [rows] = await connection.query({ sql, values: values === undefined ? [] : [...values] });
    return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
  };
}

/** Whether the server is MariaDB, as its version says: it writes a string default quoted. */
export async function isMariadb(query: Query): Promise<boolean> {
  const [row] = await query("SELECT VERSION() AS version");
  return /mariadb/i.test(String(row?.["version"]));
}
