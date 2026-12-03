// Sends statements to MySQL, and finds MariaDB's writer by the server's VERSION() (#698): reads in order on one connection, and writes in a transaction on a connection of their own, reading back the rows MySQL can't return and checking each locked write changed its row before it commits (ADR-0017, ADR-0024, ADR-0026).
import {
  boundValueAs,
  type CompiledSql,
  MysqlWriter,
  type Driver,
  sendWithReadBacks,
  type SqlWriter,
  type StatementResult,
  type Written,
} from "@forestfuture/arbor/adapter";
import type { Connections, ConnectionScope } from "./connections.ts";
import { failedOn, uniqueIndexOf, withIndexColumns, withoutValues } from "./errors.ts";
import type { Queryable, QueryResult } from "./mysql2.ts";
import { typeCast } from "./type-cast.ts";
import { writerFor } from "./writers.ts";

/** What `onQuery` hears from MySQL about a statement: how many rows it read or matched, and the key it generated. */
export interface MySQLMeta {
  /** The rows a read returned, or a write matched (found, not only changed). */
  rowCount: number;
  /** The key MySQL generated for the row a write inserted, 0 when it generated none. */
  insertId?: number | bigint;
}

/** Every query the driver sends: its error, if it fails, without the values MySQL wrote in it. */
async function queried(connection: Queryable, sql: string, values: unknown[] = []) {
  try {
    const [result] = await connection.query({ sql, values, typeCast });
    return result;
  } catch (error) {
    throw withoutValues(error);
  }
}

/** A statement's result, from MySQL's rows or its write's header. */
function resultOf(result: QueryResult): StatementResult {
  // A read's rows, or the rows a write returned with MariaDB's RETURNING, one for each it wrote.
  if (Array.isArray(result)) {
    return { rows: result, rowsAffected: result.length, meta: { rowCount: result.length } };
  }
  const { affectedRows, insertId } = result;
  const meta: MySQLMeta = { rowCount: affectedRows, insertId };
  return { rows: [], rowsAffected: affectedRows, insertId, meta };
}

/** A bound value as MySQL takes it: a datetime as zoneless UTC text, as a DATETIME column holds it. */
const mysqlValue = boundValueAs(MysqlWriter.datetimeText);

/** Sends `statement` on `connection`, its values escaped into its text. Its error keeps its table. */
async function sent(
  connection: Queryable,
  statement: Written & Partial<Pick<CompiledSql, "model">>,
): Promise<StatementResult> {
  const { sql, params } = statement;
  try {
    return resultOf(await queried(connection, sql, params.map(mysqlValue)));
  } catch (error) {
    const table = statement.model?.table;
    throw table === undefined ? error : failedOn(error, table);
  }
}

/** The error a locked write that changed no row fails its batch with: one saying its marker (ADR-0024). */
class StaleWrite extends Error {}

/**
 * Sends `statement` inside a write's transaction: a locked write that changed no row fails the
 * batch, which is rolled back, with an error saying its marker.
 */
async function sentGuarded(connection: Queryable, statement: Written): Promise<StatementResult> {
  const result = await sent(connection, statement);
  const { guardMarker } = statement;
  if (guardMarker !== undefined && result.rowsAffected === 0) {
    throw new StaleWrite(`The locked write changed no row: ${guardMarker}`);
  }
  return result;
}

/** The single place the adapter calls MySQL. */
export class MysqlDriver implements Driver<ConnectionScope | undefined> {
  readonly #connections: Connections;
  /** Each unique index's columns, read once, by its table and name. */
  readonly #indexColumns = new Map<string, Promise<string[]>>();

  constructor(connections: Connections) {
    this.#connections = connections;
  }

  async send(statement: CompiledSql, scope?: ConnectionScope): Promise<StatementResult> {
    return (await this.read([statement], scope))[0]!;
  }

  /** One after another on one connection: reads needn't be atomic. */
  async read(
    statements: readonly CompiledSql[],
    scope?: ConnectionScope,
  ): Promise<StatementResult[]> {
    const lease = await this.#connections.borrow(scope);
    try {
      const results: StatementResult[] = [];
      for (const statement of statements) results.push(await sent(lease.connection, statement));
      await lease.done();
      return results;
    } catch (error) {
      await lease.done(error);
      throw await this.#explained(error);
    }
  }

  /**
   * In one transaction, on a connection nothing else sends on: a write sent beside it on a shared
   * connection would join the transaction, and be lost if it rolls back. A failed statement
   * rolls back only itself, so the driver rolls back the rest.
   */
  async write(statements: readonly CompiledSql[]): Promise<StatementResult[]> {
    const lease = await this.#connections.own();
    const { connection } = lease;
    try {
      await queried(connection, "START TRANSACTION");
      const results = await sendWithReadBacks(statements, (statement) =>
        sentGuarded(connection, statement),
      );
      await queried(connection, "COMMIT");
      await lease.done();
      return results;
    } catch (error) {
      await queried(connection, "ROLLBACK").catch(() => {});
      await lease.done(error);
      throw await this.#explained(error);
    }
  }

  /** MySQL's writer, or MariaDB's when the server's `VERSION()` names MariaDB (#698). */
  async writer(scope?: ConnectionScope): Promise<SqlWriter> {
    const lease = await this.#connections.borrow(scope);
    try {
      const rows = await queried(lease.connection, "SELECT VERSION() AS version");
      await lease.done();
      return writerFor(Array.isArray(rows) ? String(rows[0]?.["version"]) : "");
    } catch (error) {
      await lease.done(error);
      throw error;
    }
  }

  openScope(): ConnectionScope | undefined {
    return this.#connections.openScope?.();
  }

  async closeScope(scope: ConnectionScope | undefined): Promise<void> {
    if (scope !== undefined) await this.#connections.closeScope?.(scope);
  }

  /** MySQL's errors are final: nothing is sent again. A deadlock isn't retried, as on Postgres. */
  // oxlint-disable-next-line arbor/predicate-name -- an action: it recovers, then says whether it did
  recover(): boolean {
    return false;
  }

  /**
   * `error`, a unique failure's with the columns of the index it names: MySQL names the index,
   * not its columns, so they're read from `information_schema`, once per index.
   */
  async #explained(error: unknown): Promise<unknown> {
    const index = uniqueIndexOf(error);
    if (index === undefined) return error;
    const name = `${index.table}.${index.index}`;
    let columns = this.#indexColumns.get(name);
    if (columns === undefined) {
      columns = this.#readIndexColumns(index.table, index.index);
      this.#indexColumns.set(name, columns);
      // A read that failed is tried again by the next failure.
      void columns.catch(() => this.#indexColumns.delete(name));
    }
    withIndexColumns(error, await columns.catch(() => []));
    return error;
  }

  async #readIndexColumns(table: string, index: string): Promise<string[]> {
    const lease = await this.#connections.borrow();
    try {
      const rows = await queried(
        lease.connection,
        "SELECT COLUMN_NAME AS name FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() " +
          "AND TABLE_NAME = ? AND INDEX_NAME = ? ORDER BY SEQ_IN_INDEX",
        [table, index],
      );
      await lease.done();
      return Array.isArray(rows) ? rows.map((row) => String(row["name"])) : [];
    } catch (error) {
      await lease.done(error);
      throw error;
    }
  }
}
