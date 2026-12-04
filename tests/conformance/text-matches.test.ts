import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { contains, endsWith, Model, startsWith } from "../../packages/arbor/src/index.ts";
import { openHarness, type Harness } from "../support/harness.ts";

class Sample extends Model.define({
  id: { type: "integer", null: false },
  label: "string",
  quantity: "integer",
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
] as const;

describe("text matches", () => {
  let harness: Harness;
  const ids = async (relation: { pluck(attribute: "id"): Promise<number[]> }) =>
    (await relation.pluck("id")).sort((a, b) => a - b);

  beforeAll(async () => {
    harness = await openHarness();
    const samples = harness.connect().model(Sample);
    for (const [id, label] of labels) await samples.insert({ id, label });
  });
  afterAll(() => harness.dispose());

  test("contains, startsWith and endsWith match their text anywhere, first or last", async () => {
    const samples = harness.connect().model(Sample);

    expect(await ids(samples.where({ label: contains("off") }))).toEqual([1, 2]);
    expect(await ids(samples.where({ label: startsWith("glob") }))).toEqual([7, 8]);
    expect(await ids(samples.where({ label: endsWith("b") }))).toEqual([3, 4, 5]);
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

  test('contains("") matches every row whose value isn\'t NULL', async () => {
    const samples = harness.connect().model(Sample);

    expect(await ids(samples.where({ label: contains("") }))).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  test("whereNot negates them, leaving out rows where the attribute is NULL", async () => {
    const samples = harness.connect().model(Sample);

    expect(await ids(samples.whereNot({ label: contains("b") }))).toEqual([1, 2, 6]);
  });

  test("a record built from the Relation doesn't take a text match's text", () => {
    const samples = harness.connect().model(Sample);

    expect(samples.where({ label: contains("off") }).build().label).toBeNull();
  });

  test("text that's null or undefined throws TypeError", () => {
    expect(() => contains(null as never)).toThrow(TypeError);
    expect(() => startsWith(undefined as never)).toThrow(TypeError);
    expect(() => endsWith(5 as never)).toThrow(TypeError);
  });

  test("an attribute that isn't stored as text throws TypeError", () => {
    const samples = harness.connect().model(Sample);

    expect(() => samples.where({ quantity: contains("1") as never })).toThrow(TypeError);
  });
});
