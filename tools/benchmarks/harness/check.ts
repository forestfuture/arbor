// Checks that a contender does the same work as raw `pg`, before anything is timed.
import { isDeepStrictEqual } from "node:util";
import type { Checked, ContenderProcess } from "./contender-process.ts";
import type { Inputs, OperationName } from "./operations.ts";

/** A result as text, cut short: a load's thousands of rows would bury the message. */
const shown = (result: unknown) => JSON.stringify(result, null, 1)?.slice(0, 1000);

/**
 * Throws unless each contender's result is the first one's, in full, and it sends as many queries as
 * its file says. Resolves to how many that is, by contender.
 */
export async function checkOperation(
  [baseline, ...others]: readonly ContenderProcess[],
  operation: OperationName,
  input: Inputs[OperationName],
): Promise<Map<string, number>> {
  const expected = await baseline!.check(operation, input);
  checkQueries(baseline!.name, operation, expected);
  const queries = new Map([[baseline!.name, expected.queries]]);
  for (const contender of others) {
    // oxlint-disable-next-line no-await-in-loop -- the contenders take turns
    const actual = await contender.check(operation, input);
    if (!isDeepStrictEqual(actual.result, expected.result)) {
      throw new Error(
        `${contender.name}'s ${operation} differs from ${baseline!.name}'s.\n${contender.name}: ${shown(actual.result)}\n${baseline!.name}: ${shown(expected.result)}`,
      );
    }
    checkQueries(contender.name, operation, actual);
    queries.set(contender.name, actual.queries);
  }
  return queries;
}

function checkQueries(
  name: string,
  operation: OperationName,
  { queries, expectedQueries }: Checked,
): void {
  if (queries === expectedQueries) return;
  throw new Error(
    `${name}'s ${operation} sent ${queries} queries, not the ${expectedQueries} its contender.ts says`,
  );
}
