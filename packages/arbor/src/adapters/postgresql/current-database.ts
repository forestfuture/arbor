// Which Postgres database a query from a Model's statics uses: the request's for its binding (by connection string, a Pool's included), or the binding's own, from the Worker's env (a Hyperdrive binding or a connection string) or the process's environment variable.
import {
  AnyDatabase,
  type BindingPlace,
  DatabaseExecutor,
  DatabaseLookup,
} from "@forestfuture/arbor/adapter";
import pg from "pg";
import { pgAdapter } from "./adapter.ts";
import { type Clients, connectionStringOf, PoolClients, UrlClients } from "./clients.ts";
import { connectTimeoutOf, openedWithin } from "./connect-timeout.ts";
import { PgDriver } from "./driver.ts";

/** @internal The library's key for the connection string a Database opens its clients from. */
export const pgConnectionString = Symbol("pgConnectionString");

/**
 * The clients a binding's own Database opens. In a Worker, a client per operation, as no client
 * may outlive a request. Outside one, a pool kept for the life of the process, whose idle clients
 * never hold it open, and whose broken idle clients are dropped rather than crashing it.
 */
function bindingClients(connectionString: string, place: BindingPlace): Clients {
  if (place === "worker") return new UrlClients(connectionString);
  const timeoutMs = connectTimeoutOf(connectionString);
  const pool = new pg.Pool({
    connectionString,
    allowExitOnIdle: true,
    connectionTimeoutMillis: timeoutMs,
  });
  pool.on("error", () => {});
  // An open that took too long fails with libpq's error, as a client opened from a string does.
  return new PoolClients({
    connect: () =>
      openedWithin(
        () => pool.connect(),
        timeoutMs,
        (error) => !isPoolWait(error),
      ),
  });
}

/** Whether `pg`'s pool gave up waiting for one of its clients to be free, rather than opening one. */
const isPoolWait = (error: unknown) =>
  error instanceof Error && error.message === "timeout exceeded when trying to connect";

/** Postgres's lookup: a binding is keyed by its connection string, a Hyperdrive binding's included. */
class PgLookup extends DatabaseLookup<string> {
  protected readonly connectHint = "connect(…)";

  protected loadWorkers() {
    return import("cloudflare:workers");
  }

  protected keyOf(value: unknown): string | undefined {
    return connectionStringOf(value);
  }

  protected keyOfDatabase(db: AnyDatabase): string | undefined {
    return (db as { [pgConnectionString]?: string })[pgConnectionString];
  }

  protected open(_: unknown, connectionString: string, place: BindingPlace): AnyDatabase {
    const driver = new PgDriver(bindingClients(connectionString, place));
    return new AnyDatabase(new DatabaseExecutor(pgAdapter, driver));
  }

  protected notInWorkerMessage(binding: string): string {
    return (
      `The binding ${binding} isn't in this Worker's env as a Hyperdrive binding or a connection ` +
      "string; check hyperdrive in your Wrangler config"
    );
  }
}

export const pgLookup = new PgLookup();
