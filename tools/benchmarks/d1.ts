// Counts what each contender sends to D1 for each operation, having checked that they do the same work: `vp run bench:d1`. It times nothing, since a local D1 has no network to cross.
import { countLocally } from "./harness/d1/count-locally.ts";
import { comparedWith, operationNames } from "./harness/operations.ts";

/** A tenth of the Postgres comparison's authors: real D1 is slow to seed. */
const size = { authors: 1000, postsPerAuthor: 10, commentsPerPost: 5 };

const line = (cells: string[]) =>
  cells
    .map((cell) => cell.padEnd(18))
    .join("")
    .trimEnd();

const { byContender } = await countLocally(size);
const lines = [line(["", "", "queries", "round trips"])];
for (const operation of operationNames) {
  for (const [index, [name, counts]] of [...byContender].entries()) {
    // The raw binding, which is first, has no `create`: its insert stands beside it.
    const own = counts.get(index === 0 ? comparedWith(operation) : operation);
    if (own === undefined) continue;
    const { queries, roundTrips } = own;
    lines.push(line([index === 0 ? operation : "", name, `${queries}`, `${roundTrips}`]));
  }
}
// At the end, apart from what the Workers log.
console.log(lines.join("\n"));
