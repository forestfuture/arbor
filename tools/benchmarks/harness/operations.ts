// The operations every contender performs, and what each is given. A contender's code for one follows its own documentation.
import type { DataSize } from "./data-size.ts";
import { integerBetween, type Random } from "./random.ts";

/** What each operation is given, the same for every contender. */
export interface Inputs {
  /** One author by its key. */
  "find-by-key": { id: number };
  /** The published posts written before a time, newest first: the second page of 10. */
  "filtered-page": { before: Date };
  /** The 1,000 posts that follow a key, in key order. */
  "load-1000": { after: number };
  /** The 50 authors that follow a key, each with their posts, and each post with its comments. */
  "load-two-levels": { after: number };
}

export type OperationName = keyof Inputs;

export const operationNames = [
  "find-by-key",
  "filtered-page",
  "load-1000",
  "load-two-levels",
] as const satisfies readonly OperationName[];

/** When the seed's post `n` was written (database/seed.sql). */
const postWrittenAt = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 60_000);

const input: { [Name in OperationName]: (data: DataSize, random: Random) => Inputs[Name] } = {
  "find-by-key": ({ authors }, random) => ({ id: integerBetween(1, authors, random) }),
  // At least 100 posts are older, so the page is always full.
  "filtered-page": ({ authors, postsPerAuthor }, random) => ({
    before: postWrittenAt(integerBetween(101, authors * postsPerAuthor, random)),
  }),
  "load-1000": ({ authors, postsPerAuthor }, random) => ({
    after: integerBetween(0, authors * postsPerAuthor - 1000, random),
  }),
  "load-two-levels": ({ authors }, random) => ({ after: integerBetween(0, authors - 50, random) }),
};

/** `count` inputs for the operation, for as many samples. */
export function inputsFor<Name extends OperationName>(
  operation: Name,
  data: DataSize,
  count: number,
  random: Random,
): Inputs[Name][] {
  return Array.from({ length: count }, () => input[operation](data, random));
}
