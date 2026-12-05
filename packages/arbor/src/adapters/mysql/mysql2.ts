// The part of mysql2 this adapter calls, typed here (mysql2's own types bring Node's into code that runs on Workers), and where a connection to a MySQL database comes from: a connection string's, or a Pool's.
import { createConnection as openConnection, createPool as openPool } from "mysql2/promise";

/**
 * How a column's value is read, given per query (mysql2's `typeCast`).
 * @unnamed
 */
interface TypeCastField {
  /** The column's type, by mysql2's name: `LONGLONG`, `NEWDECIMAL`, `DATETIME`, `JSON`, …. */
  readonly type: string;
  /** MariaDB's extended format for the column: `json` for a JSON column, which is LONGTEXT there. */
  readonly extendedFormat?: string;
  /** Its length in the column's definition: 1 for a `TINYINT(1)`. */
  readonly length: number;
  /** Its value as text, or null. */
  string(encoding?: string): string | null;
}

/** @unnamed */
export type TypeCast = (field: TypeCastField, next: () => unknown) => unknown;

/**
 * One query, as mysql2's `query()` takes it: its values escaped into its text.
 * @unnamed
 */
interface QueryOptions {
  sql: string;
  values?: unknown[];
  typeCast?: TypeCast;
}

/** What a write resolves to: how many rows it matched, and the key it generated. */
interface ResultHeader {
  affectedRows: number;
  insertId: number | bigint;
}

/**
 * A query's rows, or a write's header.
 * @unnamed
 */
export type QueryResult = Record<string, unknown>[] | ResultHeader;

/**
 * What sends a query: a connection of mysql2's.
 * @unnamed
 */
export interface Queryable {
  query(options: QueryOptions): Promise<[QueryResult, unknown]>;
}

/**
 * A connection lent by a Pool, given back with `release`.
 * @unnamed
 */
interface PoolConnection extends Queryable {
  release(): void;
  destroy(): void;
}

/** A connection of its own, closed with `end`. */
export interface Connection extends Queryable {
  end(): Promise<void>;
  destroy(): void;
}

/**
 * Where a Pool's connections go, and what each is: its socket, which the adapter may let the process exit with.
 * @unnamed
 */
interface CorePool {
  readonly config: { readonly connectionConfig: ConnectionConfig };
  on(
    event: "acquire" | "release" | "connection",
    listener: (connection: CoreConnection) => void,
  ): void;
}

/** @unnamed */
interface CoreConnection {
  readonly stream?: { ref?(): void; unref?(): void };
}

/**
 * What a connection reaches, as mysql2 read it from its options.
 * @unnamed
 */
export interface ConnectionConfig {
  readonly host?: string;
  readonly port?: number;
  readonly user?: string;
  readonly database?: string;
}

/** A mysql2 Pool (`mysql2/promise`'s `createPool`), as `connect` takes it: the app's own, which the app ends. */
export interface Pool {
  getConnection(): Promise<PoolConnection>;
  /** The Pool beneath the promise wrapper: its options, and its connections' events. */
  readonly pool: CorePool;
}

/** A pool the adapter opens itself, which it may end. */
export interface OwnPool extends Pool {
  end(): Promise<void>;
}

/**
 * Whether this runs in workerd, which refuses code made from strings: there mysql2 reads rows
 * without compiling a parser for them (`disableEval`), as Hyperdrive's docs say to.
 */
const inWorkerd =
  (globalThis as { navigator?: { userAgent?: string } }).navigator?.userAgent ===
  "Cloudflare-Workers";

/**
 * How every connection the adapter opens talks: UTF-8 in full, integers past 2^53 without loss,
 * and, in workerd, rows read without code made from strings.
 */
const options = { charset: "utf8mb4", supportBigNumbers: true, disableEval: inWorkerd } as const;

/** Opens a connection on `connectionString`. */
export async function connectionOn(connectionString: string): Promise<Connection> {
  return (await openConnection({ uri: connectionString, ...options })) as unknown as Connection;
}

/** A pool on `connectionString`. */
export function poolOn(connectionString: string): OwnPool {
  return openPool({ uri: connectionString, ...options }) as unknown as OwnPool;
}

/**
 * A pool whose idle connections never hold the process open: each connection's socket is let go
 * while the pool holds it, and held while it's lent, so a script exits once its queries are done.
 */
export function unrefIdle(pool: Pool): Pool {
  const letGo = (connection: CoreConnection) => connection.stream?.unref?.();
  pool.pool.on("connection", letGo);
  pool.pool.on("release", letGo);
  pool.pool.on("acquire", (connection) => connection.stream?.ref?.());
  return pool;
}
