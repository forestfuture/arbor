// Prints how closely the p50s of two or more runs agree: `vp run bench:agreement <file> <file>...`.
import { agreement } from "./harness/agreement.ts";
import { comparedWith, type OperationName } from "./harness/operations.ts";
import { readRun } from "./harness/run-file.ts";

const files = process.argv.slice(2);
if (files.length < 2) {
  console.error(
    "Usage: vp run bench:agreement <file> <file>..., files bench:compare or bench:d1:remote wrote",
  );
  process.exit(1);
}
const runs = files.map((file) => readRun(file));
// Over the plan's limit in one run, a contender has no time there to compare. When it's the raw
// binding, no contender has.
const isTimedInAll = (result: { contender: string; operation: OperationName }) =>
  !runs.some(
    (run) =>
      "overLimit" in run &&
      run.overLimit.some(({ contender, operation }) =>
        contender === "d1"
          ? operation === comparedWith(result.operation)
          : contender === result.contender && operation === result.operation,
      ),
  );
for (const each of agreement(runs.map(({ results }) => results.filter(isTimedInAll)))) {
  const percent = `${(each.difference * 100).toFixed(1)}%`;
  console.log(`${percent.padStart(6)}  ${each.contender} ${each.operation}`);
}
