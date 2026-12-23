// A contender in a process of its own, as the harness calls it: each call is a message to worker.ts, which answers it.
import { fork } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import type { ContenderModule } from "./contenders.ts";
import type { Batch } from "./measure.ts";
import type { Inputs, OperationName } from "./operations.ts";

/** What the harness asks of a contender's process. */
export type Request = { operation: OperationName } & (
  | { kind: "check"; input: Inputs[OperationName] }
  | { kind: "measure"; inputs: readonly Inputs[OperationName][]; untimed: number }
);

/** What an operation returned, as plain objects, and the queries it sent. */
export interface Checked {
  result: unknown;
  queries: number;
  /** How many the contender's file says it sends. */
  expectedQueries: number;
}

export type Response = { answer: Checked | Batch } | { error: string };

/** What a contender's process sends once it's open. */
interface Opened {
  performs: OperationName[];
}

export interface ContenderProcess {
  name: string;
  /** Whether the contender has the operation: only Arbor has `create`. */
  hasOperation(operation: OperationName): boolean;
  /** Performs the operation once, untimed. */
  check(operation: OperationName, input: Inputs[OperationName]): Promise<Checked>;
  /** Performs the operation once with each input, and times each but the first `untimed`. */
  measure(
    operation: OperationName,
    inputs: readonly Inputs[OperationName][],
    untimed: number,
  ): Promise<Batch>;
  stop(): Promise<void>;
}

const workerFile = fileURLToPath(new URL("./worker.ts", import.meta.url));

/** Starts a contender, connected to the database at `url`. */
export async function startContender(
  { name, module }: ContenderModule,
  url: string,
): Promise<ContenderProcess> {
  const worker = fork(workerFile, [module.href], {
    // As a deployed app runs: Prisma takes a stack trace on every call otherwise.
    env: { ...process.env, DATABASE_URL: url, NODE_ENV: "production" },
    serialization: "advanced", // keeps a Date a Date
  });
  // Rejects when the process ends, so a crash fails the call waiting on it rather than hanging it.
  const ended = once(worker, "exit").then(([code, signal]) => {
    const how = signal ?? `exit code ${code}`;
    throw new Error(`The ${name} contender's process ended early, with ${how}`);
  });
  ended.catch(() => {}); // stop() ends it on purpose, with no call waiting
  const next = async () => (await Promise.race([once(worker, "message"), ended]))[0] as unknown;
  const ask = async (request: Request) => {
    const answered = next();
    worker.send(request);
    const response = (await answered) as Response;
    if ("error" in response) throw new Error(`${name}, ${request.operation}: ${response.error}`);
    return response.answer;
  };
  const { performs } = (await next()) as Opened;
  return {
    name,
    hasOperation: (operation) => performs.includes(operation),
    check: (operation, input) => ask({ kind: "check", operation, input }) as Promise<Checked>,
    measure: (operation, inputs, untimed) =>
      ask({ kind: "measure", operation, inputs, untimed }) as Promise<Batch>,
    async stop() {
      if (worker.exitCode !== null || worker.signalCode !== null) return;
      const exited = once(worker, "exit");
      // A process that's being killed can lose its channel before its exit is known.
      if (worker.connected) worker.disconnect();
      await exited;
    },
  };
}
