// Prints how closely the p50s of two or more runs agree: `vp run bench:agreement <file> <file>...`.
import { agreement } from "./harness/agreement.ts";
import { readRun } from "./harness/run-file.ts";

const files = process.argv.slice(2);
if (files.length < 2) {
  console.error("Usage: vp run bench:agreement <file> <file>..., files bench:compare wrote");
  process.exit(1);
}
for (const each of agreement(files.map((file) => readRun(file).results))) {
  const percent = `${(each.difference * 100).toFixed(1)}%`;
  console.log(`${percent.padStart(6)}  ${each.contender} ${each.operation}`);
}
