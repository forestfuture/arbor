// A whole run: seeds a database, checks and times each contender on it, and writes the figures to a file.
import { checkOperation } from "./check.ts";
import { startContender, type ContenderProcess } from "./contender-process.ts";
import { contenders as allContenders, type ContenderModule } from "./contenders.ts";
import type { DataSize } from "./data-size.ts";
import { createDatabase, type BenchmarkDatabase } from "./database.ts";
import {
  comparedWith,
  inputsFor,
  isWrite,
  operationNames,
  type OperationName,
} from "./operations.ts";
import { seededRandom } from "./random.ts";
import { writeRun, type Result } from "./run-file.ts";
import { percentile } from "./statistics.ts";

export interface CompareOptions {
  /** The Postgres server's connection string. The run makes a database of its own there. */
  server: string;
  data: DataSize;
  /** Where to write the figures. */
  file: string;
  /** What to compare, the baseline first. */
  contenders?: readonly ContenderModule[];
}

/** Where the inputs' random numbers start: any number, kept so every run has the same ones. */
const seed = 941;

/** Checks every contender's every operation, then times them, one contender at a time. */
async function results(
  running: readonly ContenderProcess[],
  data: DataSize,
  database: BenchmarkDatabase,
): Promise<Result[]> {
  const random = seededRandom(seed);
  const queries = new Map<OperationName, Map<string, number>>();
  for (const operation of operationNames) {
    const [input] = inputsFor(operation, data, 1, random);
    queries.set(operation, await checkOperation(running, operation, input!, database));
  }
  const measured: Result[] = [];
  for (const operation of operationNames) {
    const inputs = inputsFor(operation, data, 100, random);
    for (const contender of running.filter((each) => each.hasOperation(operation))) {
      if (isWrite(operation)) await database.restore();
      const { latenciesMs } = await contender.measure(operation, inputs);
      measured.push({
        contender: contender.name,
        operation,
        comparedWith: comparedWith(operation),
        doesMoreWork: comparedWith(operation) !== operation,
        queries: queries.get(operation)!.get(contender.name)!,
        p50Ms: percentile(latenciesMs, 50),
      });
    }
  }
  return measured;
}

export async function compare({
  server,
  data,
  file,
  contenders = allContenders,
}: CompareOptions): Promise<void> {
  const database = await createDatabase(server, data);
  const running: ContenderProcess[] = [];
  try {
    for (const contender of contenders) running.push(await startContender(contender, database.url));
    writeRun(file, { format: 1, results: await results(running, data, database) });
  } finally {
    await Promise.all(running.map((contender) => contender.stop()));
    await database.dispose();
  }
}
