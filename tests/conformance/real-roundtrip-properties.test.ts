import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { Model } from "../../packages/arbor/src/index.ts";
import { openHarness, type Harness } from "../support/harness.ts";
import { SLOW_RUNS, SLOW_TIMEOUT } from "../support/properties.ts";

class Sample extends Model.define({ id: { type: "integer", null: false }, ratio: "real" }) {
  static table = "samples";
}

/** Any finite double: a real attribute refuses NaN and Infinity. */
const doubles = fc.double({ noNaN: true, noDefaultInfinity: true });

/**
 * A number as an app holds one, such as `Math.random()` scaled by a power of ten: most have 16
 * or 17 digits, and print without an exponent. Any double is mostly one that needs an exponent.
 */
const scaled = fc
  .tuple(
    fc.integer({ min: 1, max: Number.MAX_SAFE_INTEGER }),
    fc.integer({ min: -3, max: 12 }),
    fc.boolean(),
  )
  .map(([digits, exponent, negative]) => (negative ? -1 : 1) * (digits / 2 ** 53) * 10 ** exponent);

/** `number`, with -0 as 0: D1 and SQLite store -0 as 0, where Postgres and MySQL keep it. */
const unsigned = (number: number) => (number === 0 ? 0 : number);

// Each read takes a double from the database's text or bytes its own way, and must take the
// number that was written, every digit of it (#784).
describe("a real attribute, saved and read back through the database", () => {
  let harness: Harness;
  const samples = () => harness.connect().model(Sample);

  beforeAll(async () => {
    harness = await openHarness();
  });
  afterAll(() => harness.dispose());

  const numberLists = fc.uniqueArray(fc.oneof(scaled, doubles), {
    minLength: 1,
    maxLength: 4,
    comparator: "SameValueZero",
  });

  test("is the number that was saved", { timeout: SLOW_TIMEOUT }, async () => {
    await fc.assert(
      fc.asyncProperty(numberLists, async (numbers) => {
        await harness.reset("samples");
        for (const [index, ratio] of numbers.entries()) {
          await samples().create({ id: index + 1, ratio });
        }
        const ids = numbers.map((_, index) => index + 1);
        const expected = numbers.map(unsigned);

        const found = await samples().find(ids);
        expect(found.map(({ ratio }) => unsigned(ratio!))).toEqual(expected);
        const plucked = await samples().order({ id: "asc" }).pluck("ratio");
        expect(plucked.map((ratio) => unsigned(ratio!))).toEqual(expected);
        // A calculation's column is the database's own, not the attribute's.
        expect(unsigned((await samples().maximum("ratio"))!)).toBe(unsigned(Math.max(...numbers)));
        expect(unsigned((await samples().minimum("ratio"))!)).toBe(unsigned(Math.min(...numbers)));
      }),
      SLOW_RUNS,
    );
  });
});
