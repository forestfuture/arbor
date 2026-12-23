// Prints how closely two runs' p50s agree: `vp run bench:agreement <file> <file>`.
import { agreement } from "./harness/agreement.ts";
import { readRun } from "./harness/run-file.ts";

const [first, second] = process.argv.slice(2);
if (first === undefined || second === undefined) {
  console.error("Usage: vp run bench:agreement <file> <file>, two files bench:compare wrote");
  process.exit(1);
}
for (const each of agreement(readRun(first).results, readRun(second).results)) {
  const percent = `${(each.difference * 100).toFixed(1)}%`;
  console.log(`${percent.padStart(6)}  ${each.contender} ${each.operation}`);
}
