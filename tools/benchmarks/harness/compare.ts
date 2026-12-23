// A whole run: seeds a database, checks that every contender does the same work, times them in turn, and writes the figures to a file.
import { randomInt } from "node:crypto";
import { checkOperation } from "./check.ts";
import { startContender, type ContenderProcess } from "./contender-process.ts";
import { contenders as allContenders, type ContenderModule } from "./contenders.ts";
import type { DataSize } from "./data-size.ts";
import { createDatabase, type BenchmarkDatabase } from "./database.ts";
import { commit, machine, postgres, versionsOf } from "./environment.ts";
import type { Batch } from "./measure.ts";
import {
  comparedWith,
  inputsFor,
  isWrite,
  operationNames,
  type OperationName,
} from "./operations.ts";
import { seededRandom } from "./random.ts";
import { writeRun, type Result, type Run } from "./run-file.ts";
import type { Sampling } from "./sampling.ts";
import { relativeTo, summarize } from "./statistics.ts";
import { turns } from "./turns.ts";

export interface CompareOptions {
  /** The Postgres server's connection string. The run makes a database of its own there. */
  server: string;
  data: DataSize;
  sampling: Sampling;
  /** Where to write the figures. */
  file: string;
  /** What to compare, the baseline first. */
  contenders?: readonly ContenderModule[];
  /** Told what the run is doing, for someone watching. */
  onProgress?: (message: string) => void;
  /** Stops the run at its next turn when it aborts, and drops the database. */
  signal?: AbortSignal;
}

/** Where the inputs' random numbers start: any number, kept so every run has the same ones. */
const seed = 941;

/** The queries each contender sends for each operation, once every one is known to do the same work. */
type QueryCounts = ReadonlyMap<OperationName, ReadonlyMap<string, number>>;

/** Each contender's batches of each operation. */
type Batches = ReadonlyMap<OperationName, ReadonlyMap<string, Batch[]>>;

/** A run under way: its contenders, on its database. */
interface Running {
  running: readonly ContenderProcess[];
  database: BenchmarkDatabase;
  data: DataSize;
  turnSeed: number;
  signal: AbortSignal | undefined;
}

async function checkAll({ running, database, data, signal }: Running): Promise<QueryCounts> {
  const counts = new Map<OperationName, ReadonlyMap<string, number>>();
  for (const operation of operationNames) {
    signal?.throwIfAborted();
    const [input] = inputsFor(operation, data, 1, seededRandom(seed));
    counts.set(operation, await checkOperation(running, operation, input!, database));
  }
  return counts;
}

async function timeAll(
  { running, database, data, turnSeed, signal }: Running,
  { warmUpRounds, rounds, untimed, samples }: Sampling,
): Promise<Batches> {
  const batches = new Map(
    operationNames.map((operation) => [
      operation,
      new Map(running.map(({ name }): [string, Batch[]] => [name, []])),
    ]),
  );
  const order = {
    rounds: warmUpRounds + rounds,
    operations: operationNames,
    random: seededRandom(turnSeed),
  };
  for (const { round, operation, contender } of turns(order, running)) {
    signal?.throwIfAborted();
    if (!contender.hasOperation(operation)) continue;
    if (isWrite(operation)) await database.restore();
    // Seeded by the round, so each contender gets the same inputs in it.
    const random = seededRandom(seed + round);
    const inputs = inputsFor(operation, data, untimed + samples[operation], random);
    const batch = await contender.measure(operation, inputs, untimed);
    if (round >= warmUpRounds) batches.get(operation)!.get(contender.name)!.push(batch);
  }
  return batches;
}

/** Each operation's figures for each contender that has it, in the contenders' order. */
function resultsOf({ running }: Running, counts: QueryCounts, batches: Batches): Result[] {
  const figuresOf = (name: string, operation: OperationName) => ({
    queries: counts.get(operation)!.get(name)!,
    ...summarize(batches.get(operation)!.get(name)!),
  });
  return operationNames.flatMap((operation) => {
    const compared = comparedWith(operation);
    const baseline = figuresOf(running[0]!.name, compared);
    return running
      .filter((contender) => contender.hasOperation(operation))
      .map(({ name }) => {
        const figures = figuresOf(name, operation);
        return {
          contender: name,
          operation,
          comparedWith: compared,
          doesMoreWork: compared !== operation,
          ...figures,
          relative: relativeTo(baseline, figures),
        };
      });
  });
}

export async function compare(options: CompareOptions): Promise<Run> {
  const { server, data, sampling, file, contenders = allContenders, onProgress, signal } = options;
  // Read before the run, during which someone may commit or change a file.
  const source = { date: new Date().toISOString(), ...commit() };
  // New each time, so an order that favors a contender shows as a difference between two runs.
  const turnSeed = randomInt(2 ** 31);
  onProgress?.("Seeding the database");
  const database = await createDatabase(server, data);
  const running: ContenderProcess[] = [];
  try {
    for (const contender of contenders) running.push(await startContender(contender, database.url));
    const current = { running, database, data, turnSeed, signal };
    onProgress?.("Checking that every contender does the same work");
    const counts = await checkAll(current);
    onProgress?.("Timing them");
    const batches = await timeAll(current, sampling);
    const run: Run = {
      format: 1,
      ...source,
      versions: versionsOf(contenders),
      node: process.version,
      machine: machine(),
      postgres: await postgres(database.url),
      data,
      sampling,
      turnSeed,
      results: resultsOf(current, counts, batches),
    };
    writeRun(file, run);
    return run;
  } finally {
    try {
      await Promise.all(running.map((contender) => contender.stop()));
    } finally {
      await database.dispose();
    }
  }
}
