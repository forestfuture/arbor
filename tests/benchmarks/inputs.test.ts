// What each operation is given (#941): the same for every contender, and different from sample to sample.
import { describe, expect, test } from "vite-plus/test";
import { inputsFor } from "../../tools/benchmarks/harness/operations.ts";
import { seededRandom } from "../../tools/benchmarks/harness/random.ts";
import { smallData } from "./small-run.ts";

describe("an operation's inputs", () => {
  test("are the same for the same seed", () => {
    const first = inputsFor("find-by-key", smallData, 20, seededRandom(7));
    const second = inputsFor("find-by-key", smallData, 20, seededRandom(7));

    expect(second).toEqual(first);
  });

  test("vary from one sample to the next", () => {
    const ids = inputsFor("find-by-key", smallData, 20, seededRandom(7)).map(({ id }) => id);

    expect(new Set(ids).size).toBeGreaterThan(10);
  });

  test("never insert an author twice in one batch", () => {
    const emails = inputsFor("insert", smallData, 500, seededRandom(7)).map(({ email }) => email);

    expect(new Set(emails).size).toBe(500);
  });

  test("name rows that were seeded", () => {
    const ids = inputsFor("find-by-key", smallData, 500, seededRandom(7)).map(({ id }) => id);

    expect(Math.min(...ids)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...ids)).toBeLessThanOrEqual(smallData.authors);
  });
});
