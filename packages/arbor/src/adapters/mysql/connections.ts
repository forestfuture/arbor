// Where a Database's MySQL connections come from: a Pool (the app's, or a binding's own), or a connection string (Hyperdrive's or the app's), a connection per `withDatabase` scope or per operation.
import { type Connection, connectionOn, type Pool, type Queryable } from "./mysql2.ts";

/** A connection for one operation, and what to do when the operation is done with it. */
export interface Lease {
  connection: Queryable;
  /** Gives the connection back; `error`, when the operation failed, so a broken one isn't reused. */
  done(error?: unknown): Promise<void>;
}

/** Where a Database's connections come from. */
export interface Connections {
  /** A connection for one statement, or one read batch: `scope`'s, while it's open. */
  borrow(scope?: ConnectionScope): Promise<Lease>;
  /** A connection of its own, which nothing else sends on: for a write batch's transaction. */
  own(): Promise<Lease>;
  /** A `withDatabase` scope has begun, and ended (see the core's `Driver`). */
  openScope?(): ConnectionScope;
  closeScope?(scope: ConnectionScope): Promise<void>;
}

/** Whether a failed query left its connection unfit for another: the server or the socket ended it. */
const isConnectionLost = (error: unknown) =>
  (error as { fatal?: unknown } | undefined)?.fatal === true;

/** Connections lent by a Pool. */
export class PoolConnections implements Connections {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  async borrow(): Promise<Lease> {
    const connection = await this.#pool.getConnection();
    return {
      connection,
      done: async (error) =>
        isConnectionLost(error) ? connection.destroy() : connection.release(),
    };
  }

  own(): Promise<Lease> {
    return this.borrow();
  }
}

/** Ends `connection`. One that fails to close has nothing left to do, so it's not an error. */
async function closed(connection: Connection): Promise<void> {
  await connection.end().catch(() => connection.destroy());
}

/**
 * One `withDatabase` scope's connection: opened by its first operation, it serves the rest, one
 * at a time, and closes when the scope ends and the operations sent before then are done.
 */
export class ConnectionScope {
  readonly #open: () => Promise<Connection>;
  #connection: Promise<Connection> | undefined;
  /** Settles when the latest operation is done: each waits for the one before it. */
  #lastDone: Promise<void> = Promise.resolve();
  #hasEnded = false;

  constructor(open: () => Promise<Connection>) {
    this.#open = open;
  }

  /** Whether the scope has ended: an operation sent after it (a `waitUntil` save) opens its own. */
  get hasEnded(): boolean {
    return this.#hasEnded;
  }

  async lease(): Promise<Lease> {
    const previous = this.#lastDone;
    let finish = () => {};
    this.#lastDone = new Promise<void>((resolve) => (finish = resolve));
    await previous;
    const opening = (this.#connection ??= this.#open());
    const done = async (error?: unknown) => {
      if (isConnectionLost(error) && this.#connection === opening) this.#connection = undefined;
      finish();
    };
    try {
      return { connection: await opening, done };
    } catch (error) {
      if (this.#connection === opening) this.#connection = undefined;
      finish();
      throw error;
    }
  }

  /** Ends the scope at once, and closes its connection once its operations are done. */
  end(): void {
    this.#hasEnded = true;
    void this.#closeWhenDone();
  }

  async #closeWhenDone(): Promise<void> {
    await this.#lastDone;
    const connection = await this.#connection?.catch(() => undefined);
    if (connection !== undefined) await closed(connection);
  }
}

/**
 * Connections opened from a connection string. Inside a `withDatabase` scope, its connection
 * serves each operation; outside one, each operation opens its own and closes it when it's done,
 * as no connection may outlive a Worker's request.
 */
export class UrlConnections implements Connections {
  readonly #connectionString: string;

  constructor(connectionString: string) {
    this.#connectionString = connectionString;
  }

  openScope(): ConnectionScope {
    return new ConnectionScope(() => connectionOn(this.#connectionString));
  }

  async closeScope(scope: ConnectionScope): Promise<void> {
    scope.end();
  }

  borrow(scope?: ConnectionScope): Promise<Lease> {
    return scope === undefined || scope.hasEnded ? this.own() : scope.lease();
  }

  async own(): Promise<Lease> {
    const connection = await connectionOn(this.#connectionString);
    return { connection, done: () => closed(connection) };
  }
}
