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

    /** Rows holding `numbers`, keyed 1, 2, …, written by `write`, and those a list can hold. */
    async function written(numbers: readonly number[], write: "insertAll" | "upsertAll") {
      await harness.reset("samples");
      const rows = numbers.map((ratio, index) => ({ id: index + 1, ratio }));
      if (write === "upsertAll") {
        await samples().insertAll(rows.map(({ id }) => ({ id, ratio: 0 })));
        await samples().upsertAll(rows);
      } else {
        await samples().insertAll(rows);
      }
      const listed = rows.filter(({ ratio }) => isListable(ratio));
      const unlisted = rows.filter((row) => !listed.includes(row)).map(({ id }) => id);
      return { rows, listed, unlisted, inList: listed.map(({ ratio }) => ratio) };
    }

    const numberLists = fc.uniqueArray(doubles, {
      minLength: 1,
      maxLength: 4,
      comparator: "SameValueZero",
    });

    test("is found by its number", async () => {
      await fc.assert(
        fc.asyncProperty(numberLists, writes, async (numbers, write) => {
          const { rows, listed, unlisted, inList } = await written(numbers, write);

          const found = await Promise.all(
            numbers.map((ratio) => samples().where({ ratio }).pluck("id")),
          );
          expect(found).toEqual(rows.map(({ id }) => [id]));
          const matched = samples().where({ ratio: inList }).order({ id: "asc" });
          expect(await matched.pluck("id")).toEqual(listed.map(({ id }) => id));
          // A list orders by its numbers too.
          const backwards = samples().inOrderOf("ratio", [...inList].reverse(), { filter: false });
          expect(await backwards.order({ id: "asc" }).pluck("id")).toEqual([
            ...listed.map(({ id }) => id).reverse(),
            ...unlisted,
          ]);
        }),
        SLOW_RUNS,
      );
    });

    test("is deleted by a list holding its number", async () => {
      await fc.assert(
        fc.asyncProperty(numberLists, writes, async (numbers, write) => {
          const { unlisted, inList } = await written(numbers, write);

          await samples().where({ ratio: inList }).deleteAll();

          expect(await samples().order({ id: "asc" }).pluck("id")).toEqual(unlisted);
        }),
        SLOW_RUNS,
      );
    });
  },
);
