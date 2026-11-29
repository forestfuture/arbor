import { describe, expectTypeOf, test } from "vite-plus/test";
import { User } from "../fixtures/models/user.ts";

// Model.require's result has every named attribute, none of them null (#634).
describe("Model.require's types", () => {
  test("its result is the named attributes, each present and not null", () => {
    // Type-checked, never run: the input is missing every attribute.
    const typed = () => {
      expectTypeOf(User.require({}, "email", "role", "age")).toEqualTypeOf<{
        email: string;
        role: string;
        age: number;
      }>();
    };
    expectTypeOf(typed).toBeFunction();
  });

  test("a name that isn't an attribute is a compile error", () => {
    const typed = () => {
      // @ts-expect-error: "password" isn't an attribute of User
      User.require({}, "password");
    };
    expectTypeOf(typed).toBeFunction();
  });

  test("it takes at least one name", () => {
    const typed = () => {
      // @ts-expect-error: require needs a name
      User.require({});
    };
    expectTypeOf(typed).toBeFunction();
  });
});
