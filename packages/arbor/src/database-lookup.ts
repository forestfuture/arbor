// Finding the database a query from a Model's statics uses, the one rule every adapter follows: its binding, from the Worker's env or else the process's, matched against the request's databases.
import type { AnyDatabase } from "./database.ts";
import { databaseExecutor } from "./database.ts";
import { NoDatabase } from "./errors.ts";
import { processEnv, workersEnv, type WorkersEnv } from "./workers-env.ts";

/** Where a binding's value was read: the Worker's `env`, or the process's environment variables. */
export type BindingPlace = "worker" | "process";

/**
 * Finds a Model's database by its binding. Inside a Worker, the binding is read from
 * `cloudflare:workers`' `env`; outside one, from `process.env` when the adapter reads it. A request
 * database opened from the binding's value serves; otherwise the binding's own, opened on its
 * first query and kept for the life of the process (or of its binding). With no binding to read, the only
 * request database on the adapter serves. An adapter subclasses it with what differs: how a value
 * and a Database are keyed, how a binding's own Database opens, and how its docs say to connect.
 */
export abstract class DatabaseLookup<Key> {
  /** The Worker's env, read once: the Worker's, the same for every request (ADR-0003). */
  #env: Promise<WorkersEnv | undefined> | undefined;
  /**
   * Each binding's own Database: one whose value is an object (a D1 or Hyperdrive binding) kept by
   * that object, so it goes when the binding does; one whose value is a string, by its key.
   */
  readonly #byObject = new WeakMap<object, AnyDatabase>();
  readonly #byValue = new Map<Key, AnyDatabase>();

  /** How the adapter's docs open a Database, for errors: `connect(env.DB)`. */
  protected abstract readonly connectHint: string;
  /** Whether a binding is read from `process.env` outside a Worker: no for a binding no variable can hold. */
  protected readonly readsProcessEnv: boolean = true;

  /**
   * `import("cloudflare:workers")`, written in the adapter's own module: Wrangler only bundles that
   * literal specifier, and a test that mocks the module with the adapter inlined reaches it.
   */
  protected abstract loadWorkers(): Promise<{ env: unknown }>;

  /** The key a binding's value is matched by, or undefined when the value can't be one. */
  protected abstract keyOf(value: unknown): Key | undefined;

  /** The same key for a request's database, or undefined when it has none of this adapter's. */
  protected abstract keyOfDatabase(db: AnyDatabase): Key | undefined;

  /** Opens the binding's own Database from its value, read from `place`. */
  protected abstract open(value: unknown, key: Key, place: BindingPlace): AnyDatabase;

  /** What `NoDatabase` says when a Worker's env has no usable value for `binding`. */
  protected abstract notInWorkerMessage(binding: string): string;

  /** The database a query on `binding` uses now: one of `requested`, or the binding's own. */
  async databaseFor(
    binding: string | undefined,
    requested: readonly AnyDatabase[],
  ): Promise<AnyDatabase> {
    if (binding === undefined) return this.#onlyRequested(requested, binding);
    const workerEnv = await this.#workerEnv();
    if (workerEnv !== undefined) return this.#fromEnv(workerEnv, "worker", binding, requested);
    const env = this.readsProcessEnv ? processEnv() : undefined;
    if (env === undefined) return this.#onlyRequested(requested, binding);
    return this.#fromEnv(env, "process", binding, requested);
  }

  #workerEnv(): Promise<WorkersEnv | undefined> {
    this.#env ??= workersEnv(() => this.loadWorkers());
    return this.#env;
  }

  #fromEnv(
    env: WorkersEnv,
    place: BindingPlace,
    binding: string,
    requested: readonly AnyDatabase[],
  ): AnyDatabase {
    const value = env[binding];
    const key = value === undefined || value === "" ? undefined : this.keyOf(value);
    if (key !== undefined) {
      return (
        requested.find((db) => this.keyOfDatabase(db) === key) ??
        this.#own(value, key, place, binding)
      );
    }
    if (place === "worker") throw new NoDatabase(this.notInWorkerMessage(binding));
    if (requested.length > 0) return this.#onlyRequested(requested, binding);
    throw new NoDatabase(
      `${binding} isn't set in this process's environment; set it, or wrap the code in ` +
        `withDatabase(${this.connectHint}, …)`,
    );
  }

  #own(value: unknown, key: Key, place: BindingPlace, binding: string): AnyDatabase {
    const object = typeof value === "object" && value !== null ? value : undefined;
    let db = object === undefined ? this.#byValue.get(key) : this.#byObject.get(object);
    if (db === undefined) {
      db = this.open(value, key, place);
      db[databaseExecutor].setOrigin({ binding });
      if (object === undefined) this.#byValue.set(key, db);
      else this.#byObject.set(object, db);
    }
    return db;
  }

  /** The request's only database, when there's no binding to match, or a `NoDatabase` saying what to do. */
  #onlyRequested(requested: readonly AnyDatabase[], binding: string | undefined): AnyDatabase {
    if (requested.length === 1) return requested[0]!;
    const reason =
      requested.length > 1
        ? "withDatabase was given several, and outside a Worker a binding can't tell which"
        : binding === undefined
          ? "its Model's base class holds no generated schema, which names its binding"
          : `the binding ${binding} is only there inside a Worker`;
    throw new NoDatabase(
      `No database for this query: ${reason}. Wrap the code in withDatabase(${this.connectHint}, …), ` +
        "or use db.model(Model)",
    );
  }
}
