import { beforeAll, describe, expect, test } from "vite-plus/test";
import {
  column,
  contains,
  defineType,
  endsWith,
  eq,
  Model,
  startsWith,
  type QueryEvent,
} from "../../packages/arbor/src/index.ts";
import { User } from "../fixtures/models/user.ts";
import { openHarness, type Harness } from "../support/harness.ts";

class Sample extends Model.define({
  id: { type: "integer", null: false },
  label: "string",
  quantity: "integer",
}) {
  static table = "samples";
}

/** A sample whose label is trimmed where it's assigned or queried. */
class TrimmedSample extends Model.define({
  id: { type: "integer", null: false },
  label: "string",
}) {
  static table = "samples";

  static {
    this.normalizes("label", { with: (label) => label.trim() });
  }
}

/** Words kept as text: `"Jane Doe"` is `["Jane", "Doe"]`. */
const words = defineType({
  storedAs: "string",
  cast(input) {
    if (Array.isArray(input) && input.every((each) => typeof each === "string")) {
      return input as string[];
    }
    if (typeof input === "string") return input.split(" ");
    throw new TypeError("not words");
  },
  serialize: (list) => list.join(" "),
  deserialize: (text) => text.split(" "),
});

/** A sample whose label is a custom type stored as text. */
class WordsSample extends Model.define({
  id: { type: "integer", null: false },
  label: words,
}) {
  static table = "samples";
}

/** A sample whose label is an enum of names stored as themselves. */
class ListedSample extends Model.define({
  id: { type: "integer", null: false },
  label: { type: "string", enum: ["axb", "a_b"] },
}) {
  static table = "samples";
}

/** A sample whose label is an enum of names, each stored as other text. */
class MappedSample extends Model.define({
  id: { type: "integer", null: false },
  label: { type: "string", enum: { jane: "Jane Doe", glob: "globbing" } },
}) {
  static table = "samples";
}

/** A sample whose label is an enum whose names are each other's stored text. */
class CrossedSample extends Model.define({
  id: { type: "integer", null: false },
  label: { type: "string", enum: { a_b: "axb", axb: "a_b" } },
}) {
  static table = "samples";
}

/** Each sample's label, by id: wildcards of every database, an escape character, and NULL. */
const labels = [
  [1, "50% off"],
  [2, "5 off"],
  [3, "a_b"],
  [4, "axb"],
  [5, "a!b"],
  [6, "C:\\temp"],
  [7, "glob*?[x]"],
  [8, "globbing"],
  [9, null],
  [10, "Jane Doe"],
  [11, "a]b"],
  [12, "Émile"],
] as const;

describe("text matches", () => {
  let harness: Harness;
  const ids = async (relation: { pluck(attribute: "id"): Promise<number[]> }) =>
    (await relation.pluck("id")).sort((a, b) => a - b);

  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeAll(async () => {
    const samples = harness.connect().model(Sample);
    for (const [id, label] of labels) await samples.insert({ id, label });
    await harness.connect().model(User).insert({ id: 1, email: "Jane@Example.com" });
  });

  test("contains, startsWith and endsWith match their text anywhere, first or last", async () => {
    const samples = harness.connect().model(Sample);

    expect(await ids(samples.where({ label: contains("off") }))).toEqual([1, 2]);
    expect(await ids(samples.where({ label: startsWith("glob") }))).toEqual([7, 8]);
    expect(await ids(samples.where({ label: endsWith("b") }))).toEqual([3, 4, 5, 11]);
  });

  test("every character matches itself, a database's wildcards and escapes included", async () => {
    const samples = harness.connect().model(Sample);

    expect(await ids(samples.where({ label: contains("%") }))).toEqual([1]);
    expect(await ids(samples.where({ label: startsWith("50%") }))).toEqual([1]);
    expect(await ids(samples.where({ label: contains("a_") }))).toEqual([3]);
    expect(await ids(samples.where({ label: contains("!") }))).toEqual([5]);
    expect(await ids(samples.where({ label: contains("\\") }))).toEqual([6]);
    expect(await ids(samples.where({ label: contains("*?[") }))).toEqual([7]);
    expect(await ids(samples.where({ label: endsWith("[x]") }))).toEqual([7]);
    expect(await ids(samples.where({ label: startsWith("glob*") }))).toEqual([7]);
  });

  test("they ignore case by default", async () => {
    const samples = harness.connect().model(Sample);

    expect(await ids(samples.where({ label: contains("jane") }))).toEqual([10]);
    expect(await ids(samples.where({ label: startsWith("JANE") }))).toEqual([10]);
    expect(await ids(samples.where({ label: endsWith("dOE") }))).toEqual([10]);
    expect(await ids(samples.where({ label: contains("jane", { caseSensitive: false }) }))).toEqual(
      [10],
    );
  });

  test("caseSensitive: true matches case exactly where the column compares text exactly", async () => {
    const samples = harness.connect().model(Sample);
    const exactly = { caseSensitive: true };

    expect(await ids(samples.where({ label: contains("jane", exactly) }))).toEqual([]);
    expect(await ids(samples.where({ label: contains("Jane", exactly) }))).toEqual([10]);
    expect(await ids(samples.where({ label: startsWith("jane", exactly) }))).toEqual([]);
    expect(await ids(samples.where({ label: endsWith("Doe", exactly) }))).toEqual([10]);
    expect(await ids(samples.whereNot({ label: contains("Doe", exactly) }))).not.toContain(10);
  });

  test("caseSensitive: true still matches every character literally", async () => {
    const samples = harness.connect().model(Sample);
    const exactly = { caseSensitive: true };

    expect(await ids(samples.where({ label: contains("%", exactly) }))).toEqual([1]);
    expect(await ids(samples.where({ label: contains("a_", exactly) }))).toEqual([3]);
    expect(await ids(samples.where({ label: contains("!", exactly) }))).toEqual([5]);
    expect(await ids(samples.where({ label: contains("\\", exactly) }))).toEqual([6]);
    expect(await ids(samples.where({ label: contains("*?[", exactly) }))).toEqual([7]);
    expect(await ids(samples.where({ label: endsWith("[x]", exactly) }))).toEqual([7]);
    expect(await ids(samples.where({ label: startsWith("glob*", exactly) }))).toEqual([7]);
    expect(await ids(samples.where({ label: contains("]", exactly) }))).toEqual([7, 11]);
    expect(await ids(samples.where({ label: contains("", exactly) }))).toHaveLength(11);
  });

  test("caseSensitive: true matches as = does on the column, its collation's way", async () => {
    const users = harness.connect().model(User);
    const exactly = { caseSensitive: true };

    const equal = await users.exists({ email: "jane@example.com" });
    expect(await users.exists({ email: startsWith("jane", exactly) })).toBe(equal);
    expect(await users.exists({ email: endsWith("example.com", exactly) })).toBe(equal);
    expect(await users.exists({ email: startsWith("Jane", exactly) })).toBe(true);
  });

  test("eq with caseSensitive: false matches a value whatever its case", async () => {
    const samples = harness.connect().model(Sample);
    const ignoringCase = { caseSensitive: false };

    expect(await ids(samples.where({ label: eq("jane doe", ignoringCase) }))).toEqual([10]);
    expect(await ids(samples.where({ label: eq("JANE", ignoringCase) }))).toEqual([]);
    expect(await ids(samples.where({ label: eq(null, ignoringCase) }))).toEqual([9]);
    expect(await ids(samples.whereNot({ label: eq("AXB", ignoringCase) }))).not.toContain(4);
  });

  test("eq with caseSensitive: false normalizes its value as a plain value is", async () => {
    const samples = harness.connect().model(TrimmedSample);
    const ignoringCase = { caseSensitive: false };

    expect(await ids(samples.where({ label: eq("  JANE DOE ", ignoringCase) }))).toEqual([10]);
    expect(await ids(samples.where({ label: eq([" axb "], ignoringCase) }))).toEqual([4]);
  });

  test("eq with caseSensitive: false finds an enum's value by its name or stored text in any case", async () => {
    const listed = harness.connect().model(ListedSample);
    const mapped = harness.connect().model(MappedSample);
    const ignoringCase = { caseSensitive: false } as const;

    expect(await ids(listed.where({ label: eq("AXB", ignoringCase) }))).toEqual([4]);
    expect(await ids(listed.where({ label: eq(["A_B", "Axb"], ignoringCase) }))).toEqual([3, 4]);
    expect(await ids(mapped.where({ label: eq("JANE", ignoringCase) }))).toEqual([10]);
    expect(await ids(mapped.where({ label: eq(["jane doe", "Glob"], ignoringCase) }))).toEqual([
      8, 10,
    ]);
    expect(await ids(mapped.where({ label: eq("other", ignoringCase) }))).toEqual([]);
    expect(await ids(listed.where({ label: "AXB" as never }))).toEqual([]);
  });

  test("eq with caseSensitive: false prefers an enum's name to its stored text, as a plain value does", async () => {
    const crossed = harness.connect().model(CrossedSample);
    const ignoringCase = { caseSensitive: false } as const;

    expect(await ids(crossed.where({ label: "axb" }))).toEqual([3]);
    expect(await ids(crossed.where({ label: eq("axb", ignoringCase) }))).toEqual([3]);
    expect(await ids(crossed.where({ label: eq("AXB", ignoringCase) }))).toEqual([3]);
    expect(await ids(crossed.where({ label: eq("A_B", ignoringCase) }))).toEqual([4]);
  });

  test("eq with caseSensitive: false takes a list, bound as one value, NULL included", async () => {
    const events: QueryEvent[] = [];
    const samples = harness.connect({ onQuery: (event) => events.push(event) }).model(Sample);
    const ignoringCase = { caseSensitive: false };
    const many = [...Array.from({ length: 150 }, (_, index) => `x${index}`), "AXB", "jane DOE"];

    expect(await ids(samples.where({ label: eq(many, ignoringCase) }))).toEqual([4, 10]);
    expect(await ids(samples.where({ label: eq(["A_B", null], ignoringCase) }))).toEqual([3, 9]);
    expect(await ids(samples.where({ label: eq([], ignoringCase) }))).toEqual([]);
    expect(events.map((event) => event.params.length)).toEqual([1, 1, 0]);
  });

  test("eq is case-sensitive by default, matching as a plain value does", async () => {
    const samples = harness.connect().model(Sample);

    expect(eq("Jane Doe")).toBe("Jane Doe");
    expect(await ids(samples.where({ label: eq("jane doe") }))).toEqual([]);
    expect(await ids(samples.where({ label: eq(["Jane Doe"], { caseSensitive: true }) }))).toEqual([
      10,
    ]);
    expect(await ids(samples.where({ quantity: eq(null) }))).toHaveLength(12);
  });

  test("eq needs a value: undefined throws TypeError", () => {
    expect(() => eq(undefined)).toThrow(TypeError);
    expect(() => eq(undefined as never, { caseSensitive: false })).toThrow(TypeError);
  });

  test("ignoring case folds ASCII letters", async () => {
    const samples = harness.connect().model(Sample);
    const ignoringCase = { caseSensitive: false };

    expect(await ids(samples.where({ label: contains("MILE") }))).toEqual([12]);
    expect(await ids(samples.where({ label: eq("ÉMILE", ignoringCase) }))).toEqual([12]);
    expect(await ids(samples.where({ label: eq(["ÉMILE"], ignoringCase) }))).toEqual([12]);
  });

  test("ignoring case keeps the case of letters beyond ASCII", async () => {
    const samples = harness.connect().model(Sample);
    const ignoringCase = { caseSensitive: false };

    expect(await ids(samples.where({ label: startsWith("émile") }))).toEqual([]);
    expect(await ids(samples.where({ label: eq("émile", ignoringCase) }))).toEqual([]);
    expect(await ids(samples.where({ label: eq(["émile"], ignoringCase) }))).toEqual([]);
  });

  test('contains("") matches every row whose value isn\'t NULL', async () => {
    const samples = harness.connect().model(Sample);

    expect(await ids(samples.where({ label: contains("") }))).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12,
    ]);
  });

  test("whereNot negates them, leaving out rows where the attribute is NULL", async () => {
    const samples = harness.connect().model(Sample);

    expect(await ids(samples.whereNot({ label: contains("b") }))).toEqual([1, 2, 6, 10, 12]);
  });

  test("a record built from the Relation doesn't take a text match's text", () => {
    const samples = harness.connect().model(Sample);

    expect(samples.where({ label: contains("off") }).build().label).toBeNull();
  });

  test("text that's null, undefined, or not a string throws TypeError", () => {
    expect(() => contains(null as never)).toThrow(TypeError);
    expect(() => startsWith(undefined as never)).toThrow(TypeError);
    expect(() => endsWith(5 as never)).toThrow(TypeError);
  });

  test("eq's value is checked as a plain value is: undefined and column() throw TypeError", () => {
    const samples = harness.connect().model(Sample);
    const ignoringCase = { caseSensitive: false };

    expect(() => samples.where({ label: eq(["a", undefined as never], ignoringCase) })).toThrow(
      TypeError,
    );
    expect(() => samples.where({ label: eq(column("label") as never, ignoringCase) })).toThrow(
      TypeError,
    );
  });

  test("a custom type stored as text matches its stored text", async () => {
    const samples = harness.connect().model(WordsSample);

    expect(await ids(samples.where({ label: contains("e d") }))).toEqual([10]);
    expect(
      await ids(samples.where({ label: startsWith("Jane", { caseSensitive: true }) })),
    ).toEqual([10]);
    expect(await ids(samples.where({ label: eq("JANE doe", { caseSensitive: false }) }))).toEqual([
      10,
    ]);
  });

  test("an attribute that isn't stored as text throws TypeError", () => {
    const samples = harness.connect().model(Sample);

    expect(() => samples.where({ quantity: contains("1") as never })).toThrow(TypeError);
    expect(() =>
      samples.where({ quantity: eq(1 as never, { caseSensitive: false }) as never }),
    ).toThrow(TypeError);
  });
});
