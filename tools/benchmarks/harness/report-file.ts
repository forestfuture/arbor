// Writes a run's page (report.ts) beside the JSON file it's made from.
import { writeFileSync } from "node:fs";
import { report } from "./report.ts";
import { readRun } from "./run-file.ts";

/** Writes the page of the run in `file`, with the same name ending in `.html`, and returns its path. */
export function writeReport(file: string): string {
  const page = `${file.replace(/\.json$/, "")}.html`;
  writeFileSync(page, report(readRun(file)));
  return page;
}
