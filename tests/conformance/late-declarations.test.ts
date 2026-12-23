import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { Model } from "../../packages/arbor/src/index.ts";
import { openHarness, type Harness } from "../support/harness.ts";

class Person extends Model.define({ id: { type: "integer", null: false }, email: "string" }) {
  static table = "users";
}

// In a file of its own: what's declared on Model itself reaches every Model in the process.
describe("a declaration on Model itself", () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeEach(async () => {
    await harness.reset("users");
    await harness.exec("INSERT INTO users (id, email) VALUES (1, 'a@example.com')");
  });

  test("a callback declared on Model reaches a Model that has already loaded records", async () => {
    const people = harness.connect().model(Person);
    await people.find(1);
    const loaded: unknown[] = [];
    Model.afterFind((record) => void loaded.push(record.attributes()));

    await people.find(1);

    expect(loaded).toEqual([{ id: 1, email: "a@example.com" }]);
  });
});
