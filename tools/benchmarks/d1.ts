// Counts what each contender sends to D1 for each operation, having checked that they do the same work: `vp run bench:d1`. It times nothing, since a local D1 has no network to cross.
import { checkOperation } from "./harness/check.ts";
import { startWorkers } from "./harness/d1/workers.ts";
import { comparedWith, inputsFor, operationNames } from "./harness/operations.ts";
import { seededRandom } from "./harness/random.ts";

/** A tenth of the Postgres comparison's authors: real D1 is slow to seed. */
const size = { authors: 1000, postsPerAuthor: 10, commentsPerPost: 5 };

const line = (cells: string[]) =>
  cells
    .map((cell) => cell.padEnd(18))
    .join("")
    .trimEnd();

const workers = await startWorkers(size);
const lines = [line(["", "", "queries", "round trips"])];
try {
  const { contenders, database } = workers;
  for (const operation of operationNames) {
    const [input] = inputsFor(operation, size, 1, seededRandom(1));
    const queries = await checkOperation(contenders, operation, input!, database);
    const checked = contenders.filter(({ name }) => queries.has(name));
    for (const [index, { name, roundTrips }] of checked.entries()) {
      // The first is the raw binding, which has no `create`: its insert stands beside it.
      const trips = roundTrips.get(index === 0 ? comparedWith(operation) : operation);
      lines.push(line([index === 0 ? operation : "", name, `${queries.get(name)}`, `${trips}`]));
    }
  }
} finally {
  await workers.dispose();
}
// At the end, apart from what the Workers log.
console.log(lines.join("\n"));
