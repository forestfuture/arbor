// Which MySQL database a query from a Model's statics uses: the request's for its binding (by what its connection string reaches, a Pool's included), or the binding's own, from the Worker's env (a Hyperdrive binding or a connection string) or the process's environment variable.
import {
  AnyDatabase,
  type BindingPlace,
  DatabaseExecutor,
  DatabaseLookup,
} from "@forestfuture/arbor/adapter";
import { mysqlAdapter } from "./adapter.ts";
import { PoolConnections, UrlConnections } from "./connections.ts";
import { MysqlDriver } from "./driver.ts";
import { type ConnectionConfig, poolOn, unrefIdle } from "./mysql2.ts";

/** @internal The library's key for what a Database's connections reach. */
export const mysqlReach = Symbol("mysqlReach");

/**
 * What a connection reaches, as a key: its user, server and database. A Pool keeps no connection
 * string, only what mysql2 read from one, so a binding's string is matched by the same parts.
 */
export function reachOf({
  user = "",
  host = "localhost",
  port = 3306,
  database = "",
}: ConnectionConfig): string {
  return `${user}@${host}:${port}/${database}`;
}

/**
 * The connection string a source opens its connections from: a Hyperdrive binding's, or the
 * source itself when it's one. Undefined for anything else, such as a Pool.
 */
export function connectionStringOf(source: unknown): string | undefined {
  if (typeof source === "string") return source;
  const held = (source as { connectionString?: unknown } | undefined)?.connectionString;
  return typeof held === "string" ? held : undefined;
}

/** What a MySQL connection string reaches, or undefined when it isn't one. */
export function reachOfString(connectionString: string): string | undefined {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    return undefined;
  }
  if (url.protocol !== "mysql:") return undefined;
  return reachOf({
    user: decodeURIComponent(url.username),
    host: url.hostname,
    port: url.port === "" ? 3306 : Number(url.port),
    database: decodeURIComponent(url.pathname.slice(1)),
  });
}

/** MySQL's lookup: a binding is keyed by what its connection string reaches, a Hyperdrive binding's included. */
class MysqlLookup extends DatabaseLookup<string> {
  protected readonly connectHint = "connect(…)";

  protected loadWorkers() {
    return import("cloudflare:workers");
  }

  protected keyOf(value: unknown): string | undefined {
    const connectionString = connectionStringOf(value);
    return connectionString === undefined ? undefined : reachOfString(connectionString);
  }

  protected keyOfDatabase(db: AnyDatabase): string | undefined {
    return (db as { [mysqlReach]?: string })[mysqlReach];
  }

  /**
   * In a Worker, a connection per operation, as none may outlive a request. Outside one, a pool
   * kept for the life of the process, whose idle connections never hold it open.
   */
  protected open(value: unknown, _key: string, place: BindingPlace): AnyDatabase {
    const connectionString = connectionStringOf(value)!;
    const connections =
      place === "worker"
        ? new UrlConnections(connectionString)
        : new PoolConnections(unrefIdle(poolOn(connectionString)));
    return new AnyDatabase(new DatabaseExecutor(mysqlAdapter, new MysqlDriver(connections)));
  }

  protected notInWorkerMessage(binding: string): string {
    return (
      `The binding ${binding} isn't in this Worker's env as a Hyperdrive binding or a MySQL ` +
      "connection string; check hyperdrive in your Wrangler config"
    );
  }
}

export const mysqlLookup = new MysqlLookup();
