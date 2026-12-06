import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import {
  defineType,
  Model,
  ParameterMissing,
  type QueryEvent,
  UnknownAttribute,
} from "../../packages/arbor/src/index.ts";
import { User } from "../fixtures/models/user.ts";
import { openHarness, type Harness } from "../support/harness.ts";

// Untrusted input that must carry the named attributes: `permit`, refusing a missing one (#634).
describe("Model.require", () => {
  let harness: Harness;
  const users = () => harness.connect().model(User);

  beforeAll(async () => {
    harness = await openHarness();
  });
  afterAll(() => harness?.dispose());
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

  test.each([
    ["absent", {}],
    ["null", { email: null }],
    ["empty", { email: "" }],
    ["only whitespace", { email: " \t\n" }],
  ])("a named attribute that's %s is ParameterMissing", (_, body) => {
    const error = catchError(() => User.require(body, "email"));

    expect(error).toBeInstanceOf(ParameterMissing);
    expect(error).toMatchObject({ message: 'User.require(): missing "email"', missing: ["email"] });
  });

  test("ParameterMissing names every missing attribute, in the order given, and its Model", () => {
    const error = catchError(() =>
      User.require({ email: "jane@example.com", role: " " }, "role", "email", "age", "isActive"),
    );

    expect(error).toBeInstanceOf(ParameterMissing);
    expect(error).toMatchObject({
      message: 'User.require(): missing "role", "age" and "isActive"',
      model: User,
      missing: ["role", "age", "isActive"],
    });
  });

  test("false and 0 are present", () => {
    expect(User.require({ isActive: false, age: 0 }, "isActive", "age")).toEqual({
      isActive: false,
      age: 0,
    });
  });

  test("an empty value is missing before it's cast, so it isn't a TypeError", () => {
    expect(() => User.require({ age: "" }, "age")).toThrow(ParameterMissing);
  });

  test("reads FormData and URLSearchParams, where an empty field is missing", () => {
    const form = new FormData();
    form.append("email", "jane@example.com");
    form.append("age", "");
    const query = new URLSearchParams("isActive=on&role=&role=admin&age=31&age=");

    expect(User.require(form, "email")).toEqual({ email: "jane@example.com" });
    expect(catchError(() => User.require(form, "email", "age"))).toMatchObject({
      missing: ["age"],
    });
    expect(User.require(query, "isActive", "role")).toEqual({ isActive: true, role: "admin" });
    expect(catchError(() => User.require(query, "age"))).toMatchObject({ missing: ["age"] });
  });

  test("a name that isn't an attribute is UnknownAttribute", () => {
    expect(() => User.require({}, "password" as never)).toThrow(
      new UnknownAttribute('User has no attribute "password"'),
    );
  });

  test("input that isn't an object, FormData or URLSearchParams is a TypeError", () => {
    expect(() => User.require(["email"], "email")).toThrow(
      new TypeError("User.require() takes an object, FormData or URLSearchParams"),
    );
  });

  // With no names, it would require nothing and give {}, which a finder reads as no condition.
  test("no names is a TypeError", () => {
    const noNames: never[] = [];

    expect(() => User.require({ email: "jane@example.com" }, ...(noNames as [never]))).toThrow(
      new TypeError("User.require() needs the name of an attribute to require"),
    );
  });

  test("a value its type casts to null is missing, so the result holds no null", () => {
    const label = defineType({
      storedAs: "string",
      cast: (input) => (input === "none" ? null : String(input)),
      serialize: (value: string) => value,
      deserialize: (value) => String(value),
    });
    class Tag extends Model.define({ id: "integer", label }) {}

    expect(catchError(() => Tag.require({ label: "none" }, "label"))).toMatchObject({
      missing: ["label"],
    });
    expect(Tag.require({ label: "news" }, "label")).toEqual({ label: "news" });
  });

  test("an empty body sends no query to a find-or-create method", async () => {
    const events: QueryEvent[] = [];
    const db = harness.connect({ onQuery: (event) => events.push(event) });
    await harness.exec("INSERT INTO users (email) VALUES (?)", ["jane@example.com"]);

    await expect(async () =>
      db.model(User).findOrCreateBy(User.require({}, "email")),
    ).rejects.toThrow(ParameterMissing);
    expect(events).toEqual([]);
  });
});

function catchError(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("expected it to throw");
}
