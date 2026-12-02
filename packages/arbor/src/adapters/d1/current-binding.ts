// Which D1 database a query from a Model's statics uses: the request's for its binding, or the binding's own from `cloudflare:workers` (#77). A binding's own Database holds no per-request state.
import { AnyDatabase, DatabaseExecutor, DatabaseLookup } from "@forestfuture/arbor/adapter";
import { d1Adapter } from "./adapter.ts";
import type { Database } from "./database.ts";
import { D1Driver } from "./driver.ts";

/** @internal The library's key for a D1 database's binding and Driver. */
export const d1Parts = Symbol("d1Parts");

/**
 * D1's lookup: a binding is keyed by itself, the object in the Worker's env. No environment
 * variable can hold one, so outside a Worker only a request's database serves.
 */
class D1Lookup extends DatabaseLookup<D1Database> {
  protected readonly connectHint = "connect(env.DB)";
  protected override readonly readsProcessEnv = false;

  protected loadWorkers() {
    return import("cloudflare:workers");
  }

  protected keyOf(value: unknown): D1Database {
    return value as D1Database;
  }

  protected keyOfDatabase(db: AnyDatabase): D1Database | undefined {
    return d1Parts in db ? (db as Database)[d1Parts].binding : undefined;
  }

  protected open(_: unknown, binding: D1Database): AnyDatabase {
    return new AnyDatabase(new DatabaseExecutor(d1Adapter, new D1Driver(binding)));
  }

  protected notInWorkerMessage(binding: string): string {
    return `The binding ${binding} isn't in this Worker's env; check d1_databases in your Wrangler config`;
  }
}

export const d1Lookup = new D1Lookup();
