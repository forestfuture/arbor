import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { Model, UnknownAttribute } from "../../packages/arbor/src/index.ts";
import type { QueryEvent } from "../../packages/arbor/src/executor.ts";
import { openHarness, type Harness } from "../support/harness.ts";
import { jsonValues, objectKeys } from "../support/json-values.ts";
import { SLOW_RUNS, SLOW_TIMEOUT } from "../support/properties.ts";
import { statementKinds } from "../support/statement-kinds.ts";
import { storable } from "../support/storable.ts";

class Sample extends Model.define({
  id: { type: "integer", null: false },
  label: "string",
  quantity: "integer",
  settings: "json",
}) {
  static table = "samples";
}

const names = ["id", "label", "quantity", "settings"] as const;

/** The rows each run can find, by all of their attributes or some. */
const seeded = [
  { id: 1, label: "Jane", quantity: 1, settings: null },
  { id: 2, label: "Sam", quantity: null, settings: { theme: "dark" } },
  { id: 3, label: null, quantity: 3, settings: [1, 2] },
] as const;

/** Whether `value` is a number other than a safe integer, or a list or object holding one. */
function hasDouble(value: unknown): boolean {
  if (typeof value === "number") return !Number.isSafeInteger(value);
  if (typeof value !== "object" || value === null) return false;
  return Object.values(value).some(hasDouble);
}

/**
 * JSON values, with safe integers as their only numbers: MySQL's JSON reads other numbers back
 * a digit short at times (#775), and how attributes are copied doesn't depend on them.
 */
const values = storable(jsonValues).filter((value) => !hasDouble(value));

/**
 * Keys that aren't attributes: `__proto__` half the time, as the key that has caused bugs (#122,
 * #433), and otherwise the others an object treats specially, and any text.
 */
const otherKeys = fc.oneof(
  fc.constant("__proto__"),
  objectKeys.filter((key) => !(names as readonly string[]).includes(key)),
);

/** The attributes a new record can take any value of: all but `id`. */
const attributeNames = fc.constantFrom("label", "quantity", "settings");

/**
 * Attributes from parsed JSON, `__proto__`-style keys among them: any attributes but `id`, most
 * often, with any values, which mostly find nothing; or some of a seeded row's, which find it,
 * beside at most one key that isn't an attribute. `id` is only ever a seeded row's, with its
 * other values, so a record never collides with a row it doesn't match.
 */
const attributes = fc.oneof(
  fc
    .array(fc.tuple(fc.oneof(attributeNames, attributeNames, attributeNames, otherKeys), values), {
      maxLength: 3,
    })
    .map((entries) => Object.fromEntries(entries)),
  fc
    .tuple(
      fc.constantFrom(...seeded),
      fc.subarray([...names]),
      fc.array(fc.tuple(otherKeys, values), { maxLength: 1 }),
    )
    .map(([row, some, others]) =>
      Object.fromEntries([...some.map((name) => [name, row[name]]), ...others]),
    ),
) as fc.Arbitrary<Record<string, unknown>>;

/** `value` with an object's own keys in order, so json compares by key, not key order. */
function comparable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(comparable);
  if (typeof value !== "object" || value === null) return value;
  const entries = Object.entries(value).map(([key, held]) => [key, comparable(held)]);
  return entries.sort(([a], [b]) => (a! < b! ? -1 : a! > b! ? 1 : 0));
}

/**
 * Whether `error` is the library refusing the attributes: an unknown attribute, or a TypeError
 * that names the Model, as its refusals do, and not one from a crash.
 */
function isRefusal(error: unknown): boolean {
  if (error instanceof UnknownAttribute) return true;
  return error instanceof TypeError && /^Sample\b/.test(error.message);
}

const writes = (events: readonly QueryEvent[]) =>
  statementKinds(events).filter((kind) => kind !== "SELECT");

// Find-or-create's attributes come from outside too (a JSON body), and become both the find's
// conditions and the new record's values. A `__proto__` key copied into `{}` by assignment
// once dropped them all, so the find returned any row (#433).
describe("find-or-create, for attributes of any shape", { timeout: SLOW_TIMEOUT }, () => {
  let harness: Harness;
  const events: QueryEvent[] = [];
  const samples = () => harness.connect({ onQuery: (event) => events.push(event) }).model(Sample);

  beforeAll(async () => {
    harness = await openHarness();
    await harness.reset("samples");
    await harness.exec(
      `INSERT INTO samples (id, label, quantity, settings) VALUES ${seeded.map(() => "(?, ?, ?, ?)").join(", ")}`,
      seeded.flatMap(({ id, label, quantity, settings }) => [
        id,
        label,
        quantity,
        settings === null ? null : JSON.stringify(settings),
      ]),
    );
  });
  afterAll(() => harness.dispose());

  const methods = [
    "findOrCreateBy",
    "findOrCreateByOrThrow",
    "findOrInitializeBy",
    "createOrFindBy",
    "createOrFindByOrThrow",
  ] as const;

  test.each(methods)(
    "%s refuses them, writing nothing, or returns a record holding each one",
    async (method) => {
      let found = 0;
      await fc.assert(
        fc.asyncProperty(attributes, async (given) => {
          events.length = 0;
          let record: Sample;
          try {
            record = await samples()[method](given as never);
          } catch (error) {
            if (!isRefusal(error)) throw error;
            expect(writes(events)).toEqual([]);
            return;
          }
          if (seeded.some(({ id }) => id === record.id)) found += 1;
          const built = samples().build(given as never);
          for (const name of Object.keys(given)) {
            expect(names).toContain(name);
            const attribute = name as (typeof names)[number];
            expect(comparable(record[attribute])).toEqual(comparable(built[attribute]));
          }
        }),
        SLOW_RUNS,
      );
      // Not a pass by refusing everything: some runs find a seeded row.
      expect(found).toBeGreaterThan(0);
    },
  );
});
