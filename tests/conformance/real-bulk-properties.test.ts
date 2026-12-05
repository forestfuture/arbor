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
 * Whether a list condition can hold `number`: not a whole number past 2^53, which SQLite's list
 * reads as an integer and compares exactly with the double its column holds (#785).
 */
const isListable = (number: number) => !(Number.isInteger(number) && !Number.isSafeInteger(number));

/** How the rows are written: inserted, or upserted over rows that hold 0. */
const writes = fc.constantFrom("insertAll", "upsertAll");

// A bulk write's rows and a list's numbers are bound as one JSON value, which MySQL's JSON parser
// rounds a double in before 9.5 (#775). Each number is checked by the rows conditions find, not
// read back: MySQL's text protocol reads some doubles a digit off (#784).
describe(
  "a real attribute, written in bulk or matched in a list",
  { timeout: SLOW_TIMEOUT },
  () => {
    let harness: Harness;
    const samples = () => harness.connect().model(Sample);

    beforeAll(async () => {
      harness = await openHarness();
    });
    afterAll(() => harness.dispose());

    test("is found by its number", async () => {
      const numberLists = fc.uniqueArray(doubles, {
        minLength: 1,
        maxLength: 4,
        comparator: "SameValueZero",
      });
      await fc.assert(
        fc.asyncProperty(numberLists, writes, async (numbers, write) => {
          await harness.reset("samples");
          const rows = numbers.map((ratio, index) => ({ id: index + 1, ratio }));
          if (write === "upsertAll") {
            await samples().insertAll(rows.map(({ id }) => ({ id, ratio: 0 })));
            await samples().upsertAll(rows);
          } else {
            await samples().insertAll(rows);
          }

          const found = await Promise.all(
            numbers.map((ratio) => samples().where({ ratio }).pluck("id")),
          );
          expect(found).toEqual(rows.map(({ id }) => [id]));
          const listed = rows.filter(({ ratio }) => isListable(ratio));
          const inList = samples().where({ ratio: listed.map(({ ratio }) => ratio) });
          expect(await inList.order({ id: "asc" }).pluck("id")).toEqual(listed.map(({ id }) => id));
        }),
        SLOW_RUNS,
      );
    });
  },
);
