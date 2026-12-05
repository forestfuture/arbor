// What a database's driver does for the core: sends statements, and returns their rows, how many rows they changed, and the database's own detail; and the rows a write's read-back reads, in its transaction.
import type { CompiledSql } from "./compiler.ts";
import type { SqlWriter, Written } from "./sql/sql-writer.ts";

/** One statement's result, the same on every database. */
export interface StatementResult {
  /** The rows it returned: a read's, or a write's `RETURNING`. */
  rows: Record<string, unknown>[];
  /** How many rows it inserted, updated or deleted. */
  rowsAffected: number;
  /** The database's own timing for it, when it reports one. */
  durationMs?: number | undefined;
  /** The database's own detail about it, for `onQuery` (D1's `meta`). */
  meta?: unknown;
  /**
   * The key the database generated for the row it inserted, where it reports one (MySQL's insert
   * id): what a write's `readBack` reads its row by.
   */
  insertId?: number | bigint;
}

/**
 * Sends statements to one database. It knows nothing of Models, `onQuery` or error classes.
 * `Scope` is what it holds for a `withDatabase` scope, handed back with each statement sent inside it.
 */
export interface Driver<Scope = unknown> {
  /** Sends one statement, inside `scope` when one was opened. */
  send(statement: CompiledSql, scope?: Scope): Promise<StatementResult>;
  /** Sends reads at once where it can, resolving to each one's result. They needn't be atomic. */
  read(statements: readonly CompiledSql[], scope?: Scope): Promise<StatementResult[]>;
  /**
   * @internal Whether reads that different callers start in the same microtask turn are collected and sent
   * with one `read`: true where that saves round trips (D1's `batch()`, #219), and only where
   * `read` sends them at once rather than one after another.
   */
  readonly collectsReads?: boolean;
  /** Sends writes atomically, all or none, resolving to each one's result. */
  write(statements: readonly CompiledSql[], scope?: Scope): Promise<StatementResult[]>;
  /**
   * The writer for the database it sends to, where its adapter's family writes some SQL its own
   * way on some servers: asked once, before the first statement is sent, inside that statement's
   * `scope`, as MySQL's asks its server's `VERSION()` for MariaDB (#698). Without it, the
   * adapter's writer writes every statement.
   */
  writer?(scope?: Scope): Promise<SqlWriter>;
  /** Whether sending again can succeed after `error`, having readied the connection for it. */
  recover(error: unknown): boolean;
  /**
   * A `withDatabase` call with this database has begun: what the driver holds for it, such as a
   * connection, until `closeScope`. Each call opens its own, so overlapping requests sharing a
   * Database never share one; a call nested in a running one with the same database shares the
   * outer's. Statements sent after it ended (a `waitUntil` save) are still handed it.
   */
  openScope?(): Scope;
  /**
   * The scope `openScope` returned has ended: what it holds can be let go once its statements
   * finish. `withDatabase` waits for it, so it shouldn't wait for them.
   */
  closeScope?(scope: Scope): Promise<void>;
}

/**
 * Sends a write batch's statements in order through `send`, inside the transaction its driver
 * holds: after a statement whose rows its database can't return, the read its `readBack` makes
 * from its result, whose rows become the statement's (ADR-0026). Resolves to each one's result.
 */
export async function sendWithReadBacks<Statement extends Written>(
  statements: readonly Statement[],
  send: (statement: Statement | Written) => Promise<StatementResult>,
): Promise<StatementResult[]> {
  const results: StatementResult[] = [];
  for (const statement of statements) {
    const result = await send(statement);
    const { readBack } = statement;
    if (readBack === undefined) {
      results.push(result);
      continue;
    }
    const read = readBack(result);
    const rows = "sql" in read ? (await send(read)).rows : read.rows;
    results.push({ ...result, rows });
  }
  return results;
}
