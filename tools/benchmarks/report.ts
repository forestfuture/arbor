// Writes a run's page beside its JSON file: `vp run bench:report <file>`. bench:compare writes one for its own run.
import { writeReport } from "./harness/report-file.ts";

const [file] = process.argv.slice(2);
if (file === undefined) {
  console.error("Usage: vp run bench:report <file>, a file bench:compare wrote");
  process.exit(1);
}
console.log(`Wrote ${writeReport(file)}`);
