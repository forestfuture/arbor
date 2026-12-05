// Sends statements to an open SQLite database, synchronously: each batch one transaction with no await inside it, so no other request's statements join it.
import {
  type CompiledSql,
  type Driver,
  type StatementResult,
  boundValue,
} from "@forestfuture/arbor/adapter";
import type { SqliteHandle, SqliteStatement } from "./handle.ts";

/** SQLite's detail about a statement, for `onQuery`: how many rows it changed. */
export interface SqliteMeta {
  changes: number;
}

/** A value as SQLite binds it: an integer as one, and a boolean as 1 or 0, as D1 stores them. */
function bindable(param: unknown): unknown {
  const value = boundValue(param);
  if (typeof value === "boolean") return value ? 1n : 0n;
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return value ?? null;
}

/** An integer as the core reads one: a number when it's safe, else the `bigint`, which it refuses. */
const numberWhenSafe = (value: unknown) =>
  typeof value === "bigint" &&
  value >= BigInt(Number.MIN_SAFE_INTEGER) &&
  value <= BigInt(Number.MAX_SAFE_INTEGER)
    ? Number(value)
    : value;

/**
 * `row` with its safe integers as numbers. A column named `__proto__` is defined as a key of its
 * own, since assigning it would set the row's prototype; the rest are assigned, which keeps every
 * read fast.
 */
function readRow(row: Record<string, unknown>): Record<string, unknown> {
  const read: Record<string, unknown> = {};
  for (const [column, value] of Object.entries(row)) {
    if (column === "__proto__") {
      Object.defineProperty(read, column, {
        value: numberWhenSafe(value),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    } else {
      // oxlint-disable-next-line arbor/no-computed-key-into-object -- `__proto__`, the one key assigning mishandles, is defined above
      read[column] = numberWhenSafe(value);
    }
  }
  return read;
}

/** The single place the /sqlite entry calls SQLite. */
export class SqliteDriver implements Driver {
  readonly #handle: SqliteHandle;
  /** SQLite's counts of rows changed, in all and by the latest write, prepared once. */
  #totalChangesQuery: SqliteStatement | undefined;
  #changesQuery: SqliteStatement | undefined;

  constructor(handle: SqliteHandle) {
    this.#handle = handle;
  }

  async send(statement: CompiledSql): Promise<StatementResult> {
    return this.#run(statement);
  }

  /** Reads in one transaction, so every statement sees one snapshot while another process writes. */
  async read(statements: readonly CompiledSql[]): Promise<StatementResult[]> {
    return this.#inTransaction("BEGIN", statements);
  }

  /** Writes all or none, taking the write lock first, so another process's is waited for at once. */
  async write(statements: readonly CompiledSql[]): Promise<StatementResult[]> {
    return this.#inTransaction("BEGIN IMMEDIATE", statements);
  }

  /** Nothing to recover from: a failed statement leaves the file ready for the next. */
  // oxlint-disable-next-line arbor/predicate-name -- the Driver's action, which says whether it recovered
  recover(): boolean {
    return false;
  }

  #inTransaction(begin: string, statements: readonly CompiledSql[]): StatementResult[] {
    this.#handle.exec(begin);
    try {
      const results = statements.map((statement) => this.#run(statement));
      this.#handle.exec("COMMIT");
      return results;
    } catch (error) {
      this.#rollBack();
      throw error;
    }
  }

  /** Ends the transaction a failed batch left open, if SQLite hasn't ended it already. */
  #rollBack(): void {
    if (this.#handle.isTransaction) this.#handle.exec("ROLLBACK");
  }

  /**
   * One statement's rows and the rows it changed. A synchronous driver reports either rows or a
   * change count, so a statement's changes are read from SQLite when it changed any at all.
   */
  #run({ sql, params }: CompiledSql): StatementResult {
    const before = this.#totalChanges();
    const statement = this.#handle.prepare(sql);
    statement.setReadBigInts(true);
    const rows = statement.all(...params.map(bindable)).map(readRow);
    const rowsAffected = this.#totalChanges() === before ? 0 : this.#changes();
    const meta: SqliteMeta = { changes: rowsAffected };
    return { rows, rowsAffected, meta };
  }

  #totalChanges(): number {
    this.#totalChangesQuery ??= this.#handle.prepare("SELECT total_changes() AS n");
    return Number(this.#totalChangesQuery.all()[0]?.["n"]);
  }

  #changes(): number {
    this.#changesQuery ??= this.#handle.prepare("SELECT changes() AS n");
    return Number(this.#changesQuery.all()[0]?.["n"]);
  }
}
