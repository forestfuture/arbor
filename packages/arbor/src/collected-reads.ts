// Reads started together on one database, in one request, collected for a microtask turn and sent with one `read` (#219): each caller gets its own results or its own error, as if sent alone.
import type { CompiledSql } from "./compiler.ts";
import type { StatementResult } from "./driver.ts";
import { requestStore } from "./request-store.ts";

/** How a database sends the reads collected for it. */
export interface ReadSender {
  /** Sends one caller's reads as they'd go uncollected, reported and with its errors explained. */
  alone(statements: readonly CompiledSql[]): Promise<StatementResult[]>;
  /** Sends several callers' reads with one `read`, unreported; resolves to each one's result. */
  together(statements: readonly CompiledSql[]): Promise<StatementResult[]>;
  /** Whether sending again can succeed after `error` (a Session started again), having readied for it. */
  recover(error: unknown): boolean;
  /** Reports reads `together` sent, each with its result, `elapsed` the round trip's time. */
  report(statements: readonly CompiledSql[], results: StatementResult[], elapsed: number): void;
  /** Reports reads `together` sent that failed with `error`, each with it. */
  reportFailed(statements: readonly CompiledSql[], error: unknown, elapsed: number): void;
}

/** One caller's reads, waiting to be sent. */
interface Waiting {
  readonly statements: readonly CompiledSql[];
  settle(results: Promise<StatementResult[]>): void;
}

/** The key reads started outside any `withDatabase` call are collected under. */
const outsideRequests = {};

/**
 * The request reads are collected for: its `withDatabase` call's (a nested call's shares it), so
 * overlapping requests sharing a Database never share a batch, and none resolves another's reads.
 * Outside `withDatabase` they share one key, but never a batch: each is sent by a microtask queued
 * in the request that started it, which runs before another request's code does.
 */
function requestKey(): object {
  return requestStore()?.request ?? outsideRequests;
}

/** Collects one database's reads for a microtask turn, per request, then sends them. */
export class ReadCollector {
  readonly #sender: ReadSender;
  readonly #waiting = new Map<object, Waiting[]>();

  constructor(sender: ReadSender) {
    this.#sender = sender;
  }

  /** `statements`, one caller's, sent with the reads others start in the same microtask turn. */
  add(statements: readonly CompiledSql[]): Promise<StatementResult[]> {
    const key = requestKey();
    let waiting = this.#waiting.get(key);
    if (waiting === undefined) {
      waiting = [];
      this.#waiting.set(key, waiting);
      queueMicrotask(() => this.#flush(key));
    }
    const callers = waiting;
    return new Promise((settle) => callers.push({ statements, settle }));
  }

  /** Sends the reads waiting in this request at once: a write sends them before it's sent. */
  flush(): void {
    this.#flush(requestKey());
  }

  #flush(key: object): void {
    const waiting = this.#waiting.get(key);
    if (waiting === undefined) return;
    this.#waiting.delete(key);
    const [only] = waiting;
    if (waiting.length === 1) only!.settle(this.#sender.alone(only!.statements));
    else void this.#together(waiting);
  }

  /**
   * Sends several callers' reads with one `read`, and once more when its driver recovers from the
   * failure (D1 rejecting a Session's bookmark), each read reported with the failure first, as a
   * read sent alone would be. Otherwise, when it fails, the database doesn't say which read failed,
   * so each caller's are sent again on their own, and only those are reported.
   */
  async #together(waiting: readonly Waiting[], mayRetry = true): Promise<void> {
    const statements = waiting.flatMap((caller) => caller.statements);
    const started = performance.now();
    let results: StatementResult[];
    try {
      results = await this.#sender.together(statements);
    } catch (error) {
      if (mayRetry && this.#sender.recover(error)) {
        this.#sender.reportFailed(statements, error, performance.now() - started);
        return this.#together(waiting, false);
      }
      for (const caller of waiting) caller.settle(this.#sender.alone(caller.statements));
      return;
    }
    this.#sender.report(statements, results, performance.now() - started);
    let next = 0;
    for (const caller of waiting) {
      caller.settle(Promise.resolve(results.slice(next, (next += caller.statements.length))));
    }
  }
}
