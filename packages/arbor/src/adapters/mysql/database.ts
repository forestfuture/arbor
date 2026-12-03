// The `Database` that `connect` returns: MySQL through a Hyperdrive binding, a connection string, or the app's Pool.
import {
  AnyDatabase,
  type CacheOptions,
  DatabaseExecutor,
  type QueryEvent as AnyQueryEvent,
  type QueryListener as AnyQueryListener,
} from "@forestfuture/arbor/adapter";
import { mysqlAdapter } from "./adapter.ts";
import { type Connections, PoolConnections, UrlConnections } from "./connections.ts";
import { connectionStringOf, mysqlReach, reachOf, reachOfString } from "./current-database.ts";
import { MysqlDriver, type MySQLMeta } from "./driver.ts";
import type { Pool } from "./mysql2.ts";

/** What `onQuery` hears about a statement: its Model, SQL, bound values, timing, and MySQL's `meta`. */
export type QueryEvent = AnyQueryEvent<MySQLMeta>;

/** Hears each statement's `QueryEvent`, with MySQL's `meta`. */
export type QueryListener = AnyQueryListener<MySQLMeta>;

export interface ConnectOptions {
  /** Called once for every statement sent to MySQL, with MySQL's `meta`. */
  onQuery?: QueryListener;
  /**
   * Inside a `withDatabase` call, a read identical to one already sent there is answered from
   * memory, until a write; `cache: { request: false }` turns that off.
   */
  cache?: CacheOptions;
}

/** Where a Database's MySQL is: a Hyperdrive binding (`env.HYPERDRIVE`), a connection string, or a mysql2 Pool. */
export type MySQLSource = Hyperdrive | string | Pool;

function connectionsFor(source: MySQLSource): Connections {
  const connectionString = connectionStringOf(source);
  return connectionString === undefined
    ? new PoolConnections(source as Pool)
    : new UrlConnections(connectionString);
}

/** What `source`'s connections reach, to match a Model's binding. */
function reachOfSource(source: MySQLSource): string | undefined {
  const connectionString = connectionStringOf(source);
  if (connectionString !== undefined) return reachOfString(connectionString);
  return reachOf((source as Pool).pool.config.connectionConfig);
}

/**
 * A handle on a MySQL database; every query goes through it. `db.batch` writes in one
 * transaction, on a connection of its own.
 */
export class Database extends AnyDatabase {
  readonly #reach: string | undefined;

  constructor(source: MySQLSource, options: ConnectOptions = {}) {
    const { onQuery, cache } = options;
    super(
      new DatabaseExecutor(mysqlAdapter, new MysqlDriver(connectionsFor(source)), onQuery, cache),
    );
    this.#reach = reachOfSource(source);
  }

  /** @internal What its connections reach, to match a Model's binding. */
  get [mysqlReach](): string | undefined {
    return this.#reach;
  }
}

export function connect(source: MySQLSource, options?: ConnectOptions): Database {
  return new Database(source, options);
}
