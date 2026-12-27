// Checks on a local D1 that the contenders do the same work, and counts what each sends for it.
import { checkOperation } from "../check.ts";
import type { DataSize } from "../data-size.ts";
import { inputsFor, type OperationName, operationNames } from "../operations.ts";
import { seededRandom } from "../random.ts";
import { startWorkers } from "./workers.ts";

interface Counts {
  queries: number;
  roundTrips: number;
  /** How many rows D1 read. */
  rowsRead: number;
}

export interface LocalCounts {
  /** Each contender's counts, for each operation it has. */
  byContender: ReadonlyMap<string, ReadonlyMap<OperationName, Counts>>;
  /** How many rows filling the database wrote, its indexes included. */
  rowsWritten: number;
  /** How many it read. */
  rowsRead: number;
}

export async function countLocally(size: DataSize): Promise<LocalCounts> {
  const workers = await startWorkers(size);
  try {
    const { contenders, database, rowsWritten, rowsRead: rowsReadToFill } = workers;
    const byContender = new Map(
      contenders.map(({ name }) => [name, new Map<OperationName, Counts>()]),
    );
    for (const operation of operationNames) {
      const [input] = inputsFor(operation, size, 1, seededRandom(1));
      const queries = await checkOperation(contenders, operation, input!, database);
      const own = contenders.filter(({ hasOperation }) => hasOperation(operation));
      for (const { name, roundTrips, rowsRead } of own) {
        byContender.get(name)!.set(operation, {
          queries: queries.get(name)!,
          roundTrips: roundTrips.get(operation)!,
          rowsRead: rowsRead.get(operation)!,
        });
      }
    }
    return { byContender, rowsWritten, rowsRead: rowsReadToFill };
  } finally {
    await workers.dispose();
  }
}
