import fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";
import { ParameterMissing } from "../../packages/arbor/src/index.ts";
import { User } from "../fixtures/models/user.ts";
import { objectKeys } from "../support/json-values.ts";
import { PURE_RUNS } from "../support/properties.ts";

type Name = "email" | "role" | "isActive" | "age";
const attributeNames: Name[] = ["email", "role", "isActive", "age"];

// A request body as JSON gives it, as permit's properties make one, with blank strings and nulls
// common enough to be missing often (#634).
const keys = fc.oneof(fc.constantFrom(...attributeNames, "id", "token"), objectKeys);
const values = fc.oneof(fc.constantFrom(null, "", " ", "\t\n", false, 0), fc.jsonValue());
const bodies = fc
  .array(fc.tuple(keys, values), { maxLength: 8 })
  .map((entries) => Object.fromEntries(entries) as Record<string, unknown>);
const named = fc.subarray(attributeNames, { minLength: 1 });

/** Whether `require` should find `name` missing from `body`: absent, null, or blank text. */
function isMissing(body: Record<string, unknown>, name: Name): boolean {
  if (!Object.hasOwn(body, name)) return true;
  const value = body[name];
  return value === null || (typeof value === "string" && value.trim() === "");
}

/** What a call gives: its result, the names it found missing, or that it was a `TypeError`. */
function outcome(run: () => unknown): { result: unknown } | { missing: unknown } | "TypeError" {
  try {
    return { result: run() };
  } catch (error) {
    if (error instanceof ParameterMissing) return { missing: error.missing };
    expect(error).toBeInstanceOf(TypeError);
    return "TypeError";
  }
}

describe("Model.require, for any request body", () => {
  test("names exactly the missing attributes, in order, and otherwise gives what permit does", () => {
    fc.assert(
      fc.property(bodies, named, (body, names) => {
        const missing = names.filter((name) => isMissing(body, name));
        const required = outcome(() => User.require(body, ...names));

        if (missing.length > 0) {
          expect(required).toEqual({ missing });
        } else {
          expect(required).toEqual(outcome(() => User.permit(body, ...names)));
        }
      }),
      PURE_RUNS,
    );
  });
});
