// Checks that a contender does the same work as the first one, the raw driver, before anything is timed.
import { isDeepStrictEqual } from "node:util";
import type { Checked, ContenderProcess } from "./contender-process.ts";
import type { BenchmarkDatabase } from "./database.ts";
import { comparedWith, isWrite, type Inputs, type OperationName } from "./operations.ts";

/** What a check needs of a contender, wherever it runs. */
export type CheckedContender = Pick<ContenderProcess, "name" | "hasOperation" | "check">;

/** What a check needs of the database the contenders share. */
export type CheckedDatabase = Pick<BenchmarkDatabase, "restore" | "addedAuthors">;

/** A result as text, cut short: a load's thousands of rows would bury the message. */
const shown = (result: unknown) => JSON.stringify(result, null, 1)?.slice(0, 1000);

/** The operation performed once, and the rows it left when it writes. */
async function perform(
  contender: CheckedContender,
  operation: OperationName,
  input: Inputs[OperationName],
  database: CheckedDatabase,
): Promise<Checked & { left: unknown }> {
  if (!isWrite(operation)) return { ...(await contender.check(operation, input)), left: [] };
  await database.restore();
  const checked = await contender.check(operation, input);
  return { ...checked, left: await database.addedAuthors() };
}

/**
 * Throws unless each contender's result is the first one's, in full, it leaves the same rows, and it
 * sends as many queries as its file says. Resolves to how many that is, by contender.
 */
export async function checkOperation(
  [baseline, ...others]: readonly CheckedContender[],
  operation: OperationName,
  input: Inputs[OperationName],
  database: CheckedDatabase,
): Promise<Map<string, number>> {
  const { name } = baseline!;
  const compared = comparedWith(operation);
  const expected = await perform(baseline!, compared, input, database);
  checkQueries(name, compared, expected);
  const queries = new Map([[name, expected.queries]]);
  for (const contender of others.filter((other) => other.hasOperation(operation))) {
    const actual = await perform(contender, operation, input, database);
    const label = `${contender.name}'s ${operation}`;
    checkSame(`${label} differs from ${name}'s`, actual.result, expected.result);
    checkSame(`${label} left other rows than ${name}'s`, actual.left, expected.left);
    checkQueries(contender.name, operation, actual);
    queries.set(contender.name, actual.queries);
  }
  return queries;
}

function checkSame(difference: string, actual: unknown, expected: unknown): void {
  if (isDeepStrictEqual(actual, expected)) return;
  throw new Error(`${difference}.\nIt gave: ${shown(actual)}\nExpected: ${shown(expected)}`);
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
