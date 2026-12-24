// Starts Miniflare for the tests and benchmarks: a Worker, or several, and their bindings, in Miniflare's config, kept off the machine's dev registry and telemetry.
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Miniflare, type WorkerOptions } from "miniflare";

/** The Worker a test runs, and the bindings its env holds. */
export interface TestWorker {
  /** The path of the Worker's bundled module, which can import only the `.wasm` files beside it. Without it, the Worker is empty. */
  main?: string;
  compatibilityDate?: string;
  compatibilityFlags?: string[];
  /** D1 bindings, each to its database's id. */
  d1?: Record<string, string>;
  /** Plain-text bindings. */
  vars?: Record<string, string>;
  /** Hyperdrive bindings, each to the connection string it reaches locally. */
  hyperdrives?: Record<string, string>;
  /** The folder Miniflare keeps its local state in, as Wrangler's `.wrangler/state/v3` is. D1 databases land in its `d1` folder. Without it, they're in memory. */
  persistTo?: string;
}

type Env = NonNullable<WorkerOptions["config"]["env"]>;
type Binding = Env[string];

/** `worker` running in Miniflare. Dispose of it when the test or benchmark is done. */
export function startMiniflare(worker: TestWorker = {}): Miniflare {
  return startWorkers({ test: worker }, worker.persistTo);
}

/** Several Workers in one Miniflare, by name. Those with a D1 binding to the same id share its database. */
export function startWorkers(
  workers: Record<string, Omit<TestWorker, "persistTo">>,
  persistTo?: string,
): Miniflare {
  return new Miniflare({
    enableDevRegistry: false,
    telemetry: { enabled: false },
    resourcePersistencePath: persistTo,
    workers: Object.entries(workers).map(([name, worker]) => ({
      config: {
        name,
        compatibilityDate: worker.compatibilityDate ?? "2025-09-01",
        compatibilityFlags: worker.compatibilityFlags ?? [],
        manifest: manifest(worker.main),
        env: env(worker),
      },
    })),
  });
}

/** The Worker's modules: the file at `main` and any `.wasm` beside it, or an empty Worker. */
function manifest(main: string | undefined) {
  if (main === undefined) return modulesOf(process.cwd(), "index.mjs", "export default {}");
  const folder = dirname(main);
  const wasm = readdirSync(folder).filter((file) => file.endsWith(".wasm"));
  return modulesOf(folder, basename(main), readFileSync(main, "utf8"), wasm);
}

function modulesOf(modulesRoot: string, name: string, contents: string, wasm: string[] = []) {
  const compiled = wasm.map((file) => {
    return [file, { type: "wasm" as const, contents: readFileSync(join(modulesRoot, file)) }];
  });
  const modules = { ...Object.fromEntries(compiled), [name]: { type: "esm" as const, contents } };
  return { mainModule: name, modulesRoot, modules };
}

/** The Worker's env, each binding as Miniflare's config writes it. */
function env({ d1 = {}, vars = {}, hyperdrives = {} }: TestWorker): Env {
  return {
    ...bindings(d1, (id) => ({ type: "d1", id })),
    ...bindings(vars, (value) => ({ type: "text", value })),
    ...bindings(hyperdrives, (connectionString, name) => ({
      type: "hyperdrive",
      id: name,
      dev: { connectionString },
    })),
  };
}

/** Each of `values` as the binding `toBinding` makes of it, under the same name. */
function bindings(
  values: Record<string, string>,
  toBinding: (value: string, name: string) => Binding,
): Env {
  return Object.fromEntries(
    Object.entries(values).map(([name, value]) => [name, toBinding(value, name)]),
  );
}
