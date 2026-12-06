import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { Model } from "../../packages/arbor/src/index.ts";
import { openHarness, type Harness } from "../support/harness.ts";
import { SLOW_RUNS, SLOW_TIMEOUT } from "../support/properties.ts";
import { realLists, withoutNegativeZero } from "../support/reals.ts";

class Sample extends Model.define({ id: { type: "integer", null: false }, ratio: "real" }) {
  static table = "samples";
}

// Each read takes a double from the database's text or bytes its own way, and must take the
// number that was written, every digit of it (#784).
describe("a real attribute, saved and read back through the database", () => {
  let harness: Harness;
  const samples = () => harness.connect().model(Sample);

  beforeAll(async () => {
    harness = await openHarness();
  });
  afterAll(() => harness?.dispose());

  test("is the number that was saved", { timeout: SLOW_TIMEOUT }, async () => {
    await fc.assert(
      fc.asyncProperty(realLists, async (numbers) => {
        await harness.reset("samples");
        for (const [index, ratio] of numbers.entries()) {
          await samples().create({ id: index + 1, ratio });
        }
        const ids = numbers.map((_, index) => index + 1);
        const expected = numbers.map(withoutNegativeZero);

        const found = await samples().find(ids);
        expect(found.map(({ ratio }) => withoutNegativeZero(ratio))).toEqual(expected);
        const plucked = await samples().order({ id: "asc" }).pluck("ratio");
        expect(plucked.map(withoutNegativeZero)).toEqual(expected);
        // A calculation's column is the database's own, not the attribute's.
        expect(withoutNegativeZero(await samples().maximum("ratio"))).toBe(
          withoutNegativeZero(Math.max(...numbers)),
        );
        expect(withoutNegativeZero(await samples().minimum("ratio"))).toBe(
          withoutNegativeZero(Math.min(...numbers)),
        );
      }),
      SLOW_RUNS,
    );
  });
});
