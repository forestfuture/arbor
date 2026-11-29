import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { User } from "../fixtures/models/user.ts";
import { openHarness, type Harness } from "../support/harness.ts";

// Untrusted input that must carry the named attributes: `permit`, refusing a missing one (#634).
describe("Model.require", () => {
  let harness: Harness;
  const users = () => harness.connect().model(User);

  beforeAll(async () => {
    harness = await openHarness();
  });
  afterAll(() => harness.dispose());
  beforeEach(async () => {
    await harness.exec("DELETE FROM users");
  });

  test("keeps the named attributes, each cast, and drops every other key", async () => {
    const body = JSON.parse('{"email":"jane@example.com","isActive":"on","role":"admin"}');

    const required = User.require(body, "email", "isActive");

    expect(required).toEqual({ email: "jane@example.com", isActive: true });
    const user = await users().create(required);
    expect([user.email, user.isActive, user.role]).toEqual(["jane@example.com", true, null]);
  });
});
