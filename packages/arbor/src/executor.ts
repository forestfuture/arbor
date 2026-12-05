// Sending statements through a database's Driver, with the `withDatabase` scope they're sent in and the writer its driver finds (#698), and reporting each to `onQuery`; where a database is from, and the pinning of records to it.
import { shownValue } from "./filtering.ts";
import { type Compiled, type CompiledSql, isCompiledSql } from "./compiler.ts";
import type { Adapter } from "./adapter.ts";
import { ReadCollector } from "./collected-reads.ts";
import { translateConstraintError } from "./constraints.ts";
import type { SqlWriter } from "./sql/sql-writer.ts";
import type { Driver, StatementResult } from "./driver.ts";
import { IncompatibleRelation, TooManyBoundValues } from "./errors.ts";
import type { ModelClass } from "./model.ts";
import type { RequestCache } from "./request-cache.ts";
import { clearRequestCaches, requestStore } from "./request-store.ts";
import { explainMissingTable } from "./table-names.ts";

/**
 * Reported once for every statement sent to a database: to the database's `onQuery`, then to the
 * statement's Model's (`static onQuery`, usually on the app's base class). `meta` is the
 * database's own detail about the statement, typed by its adapter (D1's `D1Meta`).
 */
export interface QueryEvent<Meta = unknown> {
  /**
   * The Model the statement is for: its class name (`"Product"`). It's `""` for an anonymous
   * class, and a bundler that renames classes changes it; Wrangler keeps names by default.
   */
  model: string;
  sql: string;
  params: unknown[];
  durationMs: number;
  meta?: Meta;
  error?: unknown;
  /**
   * Answered from the request cache (#218): a read identical to one already sent in the same
   * `withDatabase` call, with no round trip. Its `durationMs` is 0, and it has no `meta`.
   */
  cached?: true;
}

/**
 * Hears each statement's `QueryEvent`. Declared as a method's type, so a listener typed for one
 * adapter's `meta` (a D1 app's base class) can be a Model's `static onQuery`, which any adapter calls.
 */
export type QueryListener<Meta = unknown> = {
  listener(event: QueryEvent<Meta>): void;
}["listener"];

/**
 * Calls a query listener, which never changes the query's outcome: a listener that throws is
 * logged, and the query's result or D1's error reaches the caller as it would have (#78).
 */
function notify(listener: QueryListener | undefined, event: QueryEvent): void {
  if (listener === undefined) return;
  try {
    listener(event);
  } catch (error) {
    console.error("onQuery threw; the query's result is unaffected:", error);
  }
}

/** Whether a write needs a transaction of its own: its rows are read back, or its driver checks its guard. */
const isTransacted = ({ readBack, guardMarker }: CompiledSql) =>
  readBack !== undefined || guardMarker !== undefined;

/**
 * The concrete database a handle sends to now. Private to this module (#93): callers ask
 * `oneDatabase` (through `jointly` and `pinBefore`) instead, so "is this the same database?" is
 * decided in one place.
 */
const resolve = Symbol("resolve");

/**
 * Where a Relation's or record's statements go: one database, or the current one (#77).
 * @unnamed
 */
export interface Executor {
  /** The kind of database it sends to, known before that database is found. */
  readonly adapter: Adapter;
  /** Writes the statements the compiler builds as trees in its database's SQL (ADR-0026). */
  readonly writer: SqlWriter;
  /** Runs one statement and resolves to its rows. */
  all(query: Compiled): Promise<Record<string, unknown>[]>;
  /** Runs one statement for its effect and resolves to its result. */
  run(query: Compiled): Promise<StatementResult>;
  /** Runs reads together and resolves to each one's result. They needn't be atomic. */
  read(statements: readonly Compiled[]): Promise<StatementResult[]>;
  /** Runs statements atomically: one on its own, several as one batch. */
  write(statements: readonly Compiled[]): Promise<StatementResult[]>;
  /** @internal The DatabaseExecutor that sends now: itself, or the current database's. */
  [resolve](): Promise<DatabaseExecutor>;
}

/** What a Database caches: `request: false` turns off the request cache, on by default (#218). */
export interface CacheOptions {
  /**
   * Answer a read identical to one already sent, inside the same `withDatabase` call, from
   * memory. On unless `false`.
   */
  request?: boolean;
}

/**
 * Where a database came from, for errors to name it: `connect()`'s, the request's, or a binding's.
 * @unnamed
 */
type Origin = "connect" | "request" | { binding: string };

/** How an error names a database by its origin. */
function nameOf(origin: Origin): string {
  if (origin === "connect") return "a connect() database";
  if (origin === "request") return "the request's database";
  return `the ${origin.binding} binding's database`;
}

/**
 * One database's Executor: every statement goes to its Driver and is reported to `onQuery`, and a
 * constraint failure becomes the matching `ConstraintViolation` for the statement's Model.
 */
export class DatabaseExecutor implements Executor {
  readonly adapter: Adapter;
  readonly #driver: Driver;
  readonly #onQuery: QueryListener | undefined;
  readonly #cachesRequests: boolean;
  #origin: Origin = "connect";
  /** The database's own writer, once found: its adapter's, or the one its driver finds (#698). */
  #writer: SqlWriter | undefined;
  #findingWriter: Promise<SqlWriter> | undefined;
  /** The reads started together, collected to be sent at once, where its driver collects them (#219). */
  readonly #collected: ReadCollector | undefined;

  constructor(adapter: Adapter, driver: Driver, onQuery?: QueryListener, cache: CacheOptions = {}) {
    this.adapter = adapter;
    this.#driver = driver;
    this.#onQuery = onQuery;
    this.#cachesRequests = cache.request !== false;
    this.#collected = driver.collectsReads === true ? this.#collector() : undefined;
  }

  /** Collects reads, sending one caller's as they'd go uncollected, and several callers' at once. */
  #collector(): ReadCollector {
    return new ReadCollector({
      alone: (statements) => this.#readNow(statements),
      together: (statements) => this.#driver.read(statements, this.#scope()),
      recover: (error) => this.#driver.recover(error),
      report: (statements, results, elapsed) => this.#reportAll(statements, results, elapsed),
      reportFailed: (statements, error, durationMs) => {
        for (const statement of statements) this.#report(statement, { durationMs, error });
      },
    });
  }

  /** The database's writer once it's known, and until then its adapter's. */
  get writer(): SqlWriter {
    return this.#writer ?? this.adapter.writer;
  }

  /**
   * The writer for this database: its adapter's, unless its driver finds another when it first
   * connects (#698). A failed search is tried again by the next statement.
   */
  async #databaseWriter(): Promise<SqlWriter> {
    const known = this.#knownWriter();
    if (known !== undefined) return known;
    this.#findingWriter ??= this.#driver.writer!(this.#scope()).then(
      (writer) => (this.#writer = writer),
      (error: unknown) => {
        this.#findingWriter = undefined;
        throw error;
      },
    );
    return this.#findingWriter;
  }

  async [resolve](): Promise<DatabaseExecutor> {
    return this;
  }

  /** Where this database came from; errors name it by this. */
  get origin(): Origin {
    return this.#origin;
  }

  /**
   * @internal Sets where this database came from (#170): `withDatabase` makes it `"request"`, and
   * a binding's own Database takes `{ binding }`. It lives on the executor because records keep
   * their DatabaseExecutor and outlive `withDatabase`, so a per-request lookup couldn't find it later.
   * Sticky: a Database given to `withDatabase` is "the request's database" for its life, including
   * when it's used explicitly outside `withDatabase`.
   */
  setOrigin(origin: Origin): void {
    this.#origin = origin;
  }

  /** @internal A `withDatabase` scope with this database has begun: what its driver holds for it. */
  openScope(): unknown {
    return this.#driver.openScope?.();
  }

  /** @internal The scope `openScope` began has ended. */
  async closeScope(scope: unknown): Promise<void> {
    await this.#driver.closeScope?.(scope);
  }

  /** What the driver opened for the `withDatabase` scope a statement is sent in, if any. */
  #scope(): unknown {
    return requestStore()?.scopes.get(this)?.held;
  }

  /** The request cache of the running `withDatabase` scope a statement is sent in, if any. */
  #cache(): RequestCache | undefined {
    if (!this.#cachesRequests) return undefined;
    const store = requestStore();
    if (store?.uncached === true) return undefined;
    const scope = store?.scopes.get(this);
    return scope === undefined || scope.hasEnded ? undefined : scope.cache;
  }

  /** The database's writer, when it's known without asking its driver. */
  #knownWriter(): SqlWriter | undefined {
    return this.#writer ?? (this.#driver.writer === undefined ? this.adapter.writer : undefined);
  }

  /** Runs one statement and resolves to its rows. */
  async all(query: Compiled): Promise<Record<string, unknown>[]> {
    return this.#whenSendable([query], async ([sent]) => (await this.#readOne(sent!)).rows);
  }

  /** Sends one read, unless the request cache has its answer, or an identical read is in flight. */
  async #readOne(query: CompiledSql): Promise<StatementResult> {
    const cache = this.#cache();
    const cached = cache?.get(query);
    if (cached === undefined) {
      const answer =
        this.#collected === undefined
          ? this.#one(query)
          : this.#collected.add([query]).then(([result]) => result!);
      cache?.set(query, answer);
      return answer;
    }
    const result = await cached;
    this.#reportCached(query);
    return result;
  }

  /** Runs one statement for its effect and resolves to its result. */
  async run(query: Compiled): Promise<StatementResult> {
    return (await this.write([query]))[0]!;
  }

  /** Runs reads together and resolves to each one's result. */
  async read(statements: readonly Compiled[]): Promise<StatementResult[]> {
    return this.#whenSendable(statements, (sent) => this.#readSent(sent));
  }

  /** Runs reads written as SQL together, answering from the request cache where it can. */
  async #readSent(sent: readonly CompiledSql[]): Promise<StatementResult[]> {
    const cache = this.#cache();
    if (cache === undefined) return this.#readTogether(sent);
    const hits = sent.map((statement) => cache.get(statement));
    const missing = sent.filter((_, index) => hits[index] === undefined);
    const fetched = this.#readTogether(missing);
    missing.forEach((statement, index) =>
      cache.set(
        statement,
        fetched.then((results) => results[index]!),
      ),
    );
    const answers = await Promise.all(hits.map((hit) => hit ?? Promise.resolve(null)));
    sent.forEach((statement, index) => {
      if (hits[index] !== undefined) this.#reportCached(statement);
    });
    const results = await fetched;
    let next = 0;
    return answers.map((answer) => answer ?? results[next++]!);
  }

  /** Sends reads together, unless there are none, with any other reads started with them (#219). */
  #readTogether(statements: readonly CompiledSql[]): Promise<StatementResult[]> {
    if (this.#collected === undefined || statements.length === 0) return this.#readNow(statements);
    return this.#collected.add(statements);
  }

  /** Sends reads now: one on its own, several together. */
  #readNow(statements: readonly CompiledSql[]): Promise<StatementResult[]> {
    const [only] = statements;
    if (statements.length === 1 && only !== undefined) return this.#one(only).then((r) => [r]);
    return this.#together(statements, () => this.#driver.read(statements, this.#scope()));
  }

  /**
   * `query` as it's sent and reported: written as SQL, if it's a tree. Throws
   * `TooManyBoundValues` when it binds more values than the database takes (#540).
   */
  #sendable(compiled: Compiled, writer: SqlWriter): CompiledSql {
    const query = this.#written(compiled, writer);
    const { name, maxBoundValues } = this.adapter;
    const count = query.params.length;
    if (count > maxBoundValues) {
      throw new TooManyBoundValues(
        `${name} binds at most ${maxBoundValues} values a statement; this one binds ${count}`,
      );
    }
    return query;
  }

  /**
   * Sends `statements` with `send`, each as it's sent and reported. When the writer is known it
   * calls `send` at once, so the `withDatabase` scope an operation began in is the one it's sent
   * in; it waits only for a driver finding the writer when the database first connects (#698).
   */
  #whenSendable<T>(
    statements: readonly Compiled[],
    send: (sent: CompiledSql[]) => Promise<T>,
  ): Promise<T> {
    const written = (writer: SqlWriter) =>
      send(statements.map((statement) => this.#sendable(statement, writer)));
    const known = this.#knownWriter();
    return known === undefined ? this.#databaseWriter().then(written) : written(known);
  }

  /**
   * `compiled` as SQL: a tree written by its database's writer (ADR-0026), and SQL another writer
   * wrote ahead written again from its tree, keeping its stale guard's marker (#698).
   */
  #written(compiled: Compiled, writer: SqlWriter): CompiledSql {
    const { model } = compiled;
    if (!isCompiledSql(compiled)) return { ...writer.write(compiled.tree), model };
    const { source, guardMarker } = compiled;
    if (source === undefined || source.writer === writer) return compiled;
    const rewritten = { ...writer.write(source.tree), model };
    return guardMarker === undefined ? rewritten : { ...rewritten, guardMarker };
  }

  /** `statements`, sent by `send`, unless there are none. On failure every one is reported. */
  async #together(
    statements: readonly CompiledSql[],
    send: () => Promise<StatementResult[]>,
    mayRetry = true,
  ): Promise<StatementResult[]> {
    if (statements.length === 0) return [];
    const started = performance.now();
    let results: StatementResult[];
    try {
      results = await send();
    } catch (error) {
      const durationMs = performance.now() - started;
      for (const statement of statements) this.#report(statement, { durationMs, error });
      if (mayRetry && this.#driver.recover(error)) return this.#together(statements, send, false);
      throw this.#explained(
        error,
        statements.map(({ model }) => model),
      );
    }
    this.#reportAll(statements, results, performance.now() - started);
    return results;
  }

  /** Reports statements sent together, each with its result's timing, or the round trip's. */
  #reportAll(
    statements: readonly CompiledSql[],
    results: StatementResult[],
    elapsed: number,
  ): void {
    statements.forEach((statement, index) => {
      const { durationMs = elapsed, meta } = results[index]!;
      this.#report(statement, { durationMs, meta });
    });
  }

  /**
   * Runs statements atomically: one on its own, several all or none. Resolves to each result. One
   * whose rows are read back, or whose stale guard its driver checks, is a batch of its own, so
   * the driver holds a transaction for it (ADR-0026, ADR-0024).
   */
  async write(statements: readonly Compiled[]): Promise<StatementResult[]> {
    return this.#whenSendable(statements, (sent) => this.#writeSent(sent));
  }

  /** Runs writes written as SQL: one on its own, several in the driver's transaction. */
  async #writeSent(sent: readonly CompiledSql[]): Promise<StatementResult[]> {
    const [only] = sent;
    if (sent.length === 1 && only !== undefined && !isTransacted(only)) {
      return [await this.#writing(() => this.#one(only))];
    }
    return this.#writing(() => this.#together(sent, () => this.#driver.write(sent, this.#scope())));
  }

  /**
   * Sends a write, clearing the request caches before it's sent and again once it settles, failed
   * or not: a read sent meanwhile may have read the rows before it, so its answer isn't kept.
   */
  async #writing<T>(send: () => Promise<T>): Promise<T> {
    // A read started before the write goes first, never waiting for it (#219).
    this.#collected?.flush();
    clearRequestCaches();
    try {
      return await send();
    } finally {
      clearRequestCaches();
    }
  }

  async #one(query: CompiledSql, mayRetry = true): Promise<StatementResult> {
    const started = performance.now();
    let result: StatementResult;
    try {
      result = await this.#driver.send(query, this.#scope());
    } catch (error) {
      this.#report(query, { durationMs: performance.now() - started, error });
      if (mayRetry && this.#driver.recover(error)) return this.#one(query, false);
      throw this.#explained(error, [query.model]);
    }
    this.#report(query, { durationMs: performance.now() - started, meta: result.meta });
    return result;
  }

  /** What to throw for `error` from a statement on `models`' tables. */
  #explained(error: unknown, models: readonly ModelClass[]): unknown {
    const { adapter } = this;
    return (
      adapter.refusal(error) ??
      explainMissingTable(adapter, translateConstraintError(adapter, error, models), models)
    );
  }

  /** Reports a read answered from the request cache: no time, and no `meta`. */
  #reportCached(statement: CompiledSql): void {
    this.#report(statement, { durationMs: 0, cached: true });
  }

  /** Reports a statement to the database's listener, then to its Model's (`static onQuery`). */
  #report(
    { sql, params, model }: CompiledSql,
    outcome: Pick<QueryEvent, "durationMs" | "meta" | "error" | "cached">,
  ): void {
    // A filtered attribute's values are "[FILTERED]" here; D1 got the real ones (#83).
    const event: QueryEvent = {
      model: model.name,
      sql,
      params: params.map(shownValue),
      ...outcome,
    };
    notify(this.#onQuery, event);
    notify(model.onQuery, event);
  }
}

/** An Executor that finds its DatabaseExecutor when a statement runs, and sends the statement there. */
abstract class ForwardingExecutor implements Executor {
  abstract get adapter(): Adapter;

  get writer(): SqlWriter {
    return this.adapter.writer;
  }

  abstract [resolve](): Promise<DatabaseExecutor>;

  async all(query: Compiled): Promise<Record<string, unknown>[]> {
    return (await this[resolve]()).all(query);
  }

  async run(query: Compiled): Promise<StatementResult> {
    return (await this[resolve]()).run(query);
  }

  async read(statements: readonly Compiled[]): Promise<StatementResult[]> {
    return (await this[resolve]()).read(statements);
  }

  async write(statements: readonly Compiled[]): Promise<StatementResult[]> {
    return (await this[resolve]()).write(statements);
  }
}

/**
 * The current database's Executor (#77): finds the DatabaseExecutor to use each time a statement runs,
 * the request's or the binding's, so a Relation built from a Model's statics can be built anywhere.
 */
export class CurrentExecutor extends ForwardingExecutor {
  readonly #adapter: () => Adapter;
  readonly #find: () => Promise<DatabaseExecutor>;

  constructor(adapter: () => Adapter, find: () => Promise<DatabaseExecutor>) {
    super();
    this.#adapter = adapter;
    this.#find = find;
  }

  get adapter(): Adapter {
    return this.#adapter();
  }

  [resolve](): Promise<DatabaseExecutor> {
    return this.#find();
  }
}

/** The DatabaseExecutor `handle` sends to now. */
export function databaseNow(handle: Executor): Promise<DatabaseExecutor> {
  return handle[resolve]();
}

/**
 * The one database these handles resolve to now: their DatabaseExecutor. Two databases throw
 * `IncompatibleRelation` (#93): "`needs` on one database", naming where each came from. Every
 * check of "the same database" (merge, or, scopes, batches, saves) and every pin goes here.
 */
async function oneDatabase(
  handles: readonly [Executor, ...Executor[]],
  needs: string,
): Promise<DatabaseExecutor> {
  const databases = [...new Set(await Promise.all(handles.map((handle) => handle[resolve]())))];
  const [first, second] = databases as [DatabaseExecutor, DatabaseExecutor | undefined];
  if (second !== undefined) {
    const [one, two] = [nameOf(first.origin), nameOf(second.origin)];
    throw new IncompatibleRelation(
      `${needs} on one database; these are on ${one} and ${one === two ? "another" : two}`,
    );
  }
  return first;
}

/** A record's link to its database: the one it is on now, and a way to move it to another. */
interface DatabaseLink {
  readonly executor: Executor;
  belongTo(executor: Executor): void;
}

/**
 * The one database `links` (and `handles`, a batch's statements) share, each record pinned to
 * it before anything runs (#93): two databases throw `IncompatibleRelation`, with no validation,
 * callback or write run. A record keeps the database it was first written on.
 */
export async function pinBefore(
  links: readonly DatabaseLink[],
  needs: string,
  handles: readonly Executor[] = [],
): Promise<DatabaseExecutor> {
  const all = [...handles, ...links.map((link) => link.executor)];
  const database = await oneDatabase(all as [Executor, ...Executor[]], needs);
  for (const link of links) link.belongTo(database);
  return database;
}

/**
 * The records a write prepared, pinned to its database too: any a callback added on the way,
 * from another database, still throws `IncompatibleRelation` before anything is written.
 */
export async function pinClaimed(
  links: readonly DatabaseLink[],
  database: DatabaseExecutor,
  needs: string,
): Promise<void> {
  await pinBefore(links, needs, [database]);
}

/**
 * Handles combined into one (`merge`, `or`, a scope's result): checked when a statement runs, since
 * a level-1 binding can only be found then. The same handle twice is just that handle.
 */
export function jointly(a: Executor, b: Executor, needs: string): Executor {
  return a === b ? a : new JointExecutor([a, b], needs);
}

/** Several handles that must be one database, found each time a statement runs. */
class JointExecutor extends ForwardingExecutor {
  readonly #handles: readonly [Executor, ...Executor[]];
  readonly #needs: string;

  constructor(handles: readonly [Executor, ...Executor[]], needs: string) {
    super();
    this.#handles = handles;
    this.#needs = needs;
  }

  get adapter(): Adapter {
    return this.#handles[0].adapter;
  }

  [resolve](): Promise<DatabaseExecutor> {
    return oneDatabase(this.#handles, this.#needs);
  }
}
