// Compares Arbor with other ORMs on Postgres, prints the figures and writes them as JSON and a web page, which `--open` opens: `vp run bench:compare`. The README says how to read them.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { compare } from "./harness/compare.ts";
import { openPage } from "./harness/open-page.ts";
import { writeReport } from "./harness/report-file.ts";
import { benchmarkServer } from "./harness/server.ts";
import { table } from "./harness/table.ts";

const { values } = parseArgs({
  options: {
    file: { type: "string" },
    open: { type: "boolean", default: false },
    rounds: { type: "string", default: "30" },
  },
});
const rounds = Number(values.rounds);
if (!Number.isInteger(rounds) || rounds < 1) {
  throw new Error(`--rounds takes a whole number of 1 or more, not ${values.rounds}`);
}
const time = new Date().toISOString().replaceAll(":", "-").slice(0, 19);
const file = values.file ?? fileURLToPath(new URL(`./results/${time}.json`, import.meta.url));
mkdirSync(dirname(file), { recursive: true });

// Ctrl-C reaches the contenders' processes too, so the run fails or stops, then drops its database.
const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.once(signal, () => stop.abort(new Error(`Stopped by ${signal}`)));
}

const run = await compare({
  server: benchmarkServer,
  data: { authors: 10_000, postsPerAuthor: 10, commentsPerPost: 5 },
  sampling: {
    warmUpRounds: 5,
    rounds,
    untimed: 5,
    samples: {
      "find-by-key": 100,
      "filtered-page": 100,
      "load-1000": 20,
      "load-two-levels": 10,
      insert: 50,
      create: 50,
    },
  },
  file,
  onProgress: (message) => console.log(message),
  signal: stop.signal,
});
const page = writeReport(file);
console.log(`\n${table(run)}\n\nWrote ${file}\nand its page, ${page}`);
if (values.open) openPage(page);
