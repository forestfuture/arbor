import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { Model } from "../../packages/arbor/src/index.ts";
import { openHarness, type Harness } from "../support/harness.ts";

/** What each `Member` read as its validation context, and where. */
const seen: [string, unknown][] = [];

class Member extends Model.define({
  id: { type: "integer", null: false },
  email: "string",
  role: "string",
}) {
  static table = "users";
  static validationContexts = ["signup"] as const;

  static {
    this.beforeValidation((member) => {
      seen.push(["beforeValidation", member.validationContext]);
    });
    this.validates("role", {
      presence: true,
      if: (member) => {
        seen.push(["if", member.validationContext]);
        return member.validationContext === "update";
      },
    });
    this.afterValidation((member) => {
      seen.push(["afterValidation", member.validationContext]);
    });
  }
}

let harness: Harness;

beforeAll(async () => {
  harness = await openHarness();
});
afterAll(() => harness.dispose());
beforeEach(async () => {
  seen.length = 0;
  await harness.reset("posts", "users");
});

describe("validationContext", () => {
  test('reads "create" while a new record is validated', async () => {
    const member = harness.connect().model(Member).build({ email: "jane@example.com" });

    expect(await member.isValid()).toBe(true);
    expect(seen).toEqual([
      ["beforeValidation", "create"],
      ["if", "create"],
      ["afterValidation", "create"],
    ]);
  });

  test('reads "update" while a saved record is validated', async () => {
    const member = await harness.connect().model(Member).create({ email: "jane@example.com" });
    seen.length = 0;

    expect(await member.isValid()).toBe(false);
    expect(seen).toEqual([
      ["beforeValidation", "update"],
      ["if", "update"],
      ["afterValidation", "update"],
    ]);
  });
});
