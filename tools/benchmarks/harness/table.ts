// A run's figures as text, for the terminal.
import type { Result, Run } from "./run-file.ts";

const columns = ["", "p50", "p95", "CPU", "queries"];

const times = (ratio: number) => `${ratio.toFixed(2)}x`;
const ms = (value: number) => `${value.toFixed(3)} ms`;

function row({ contender, p50Ms, p95Ms, cpuMs, queries, relative, doesMoreWork }: Result) {
  return [
    `  ${contender}${doesMoreWork ? " (does more work)" : ""}`,
    `${ms(p50Ms)} ${times(relative.p50)}`,
    `${ms(p95Ms)} ${times(relative.p95)}`,
    `${ms(cpuMs)} ${times(relative.cpu)}`,
    String(queries),
  ];
}

/** Each operation with its contenders' figures, each beside its ratio to raw `pg`'s. */
export function table({ results }: Run): string {
  const operations = [...new Set(results.map(({ operation }) => operation))];
  return operations
    .map((operation) => {
      const own = results.filter((result) => result.operation === operation);
      const { comparedWith } = own[0]!;
      const title =
        comparedWith === operation ? operation : `${operation}, beside pg's ${comparedWith}`;
      return [title, ...[columns, ...own.map(row)].map(line)].join("\n");
    })
    .join("\n\n");
}

const line = ([name = "", ...figures]: string[]) =>
  [name.padEnd(28), ...figures.map((figure) => figure.padStart(20))].join("").trimEnd();
