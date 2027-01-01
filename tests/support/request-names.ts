// The User attributes the permit and require properties name, as a controller would (#82, #634).
import * as fc from "fast-check";

export type Name = "email" | "role" | "isActive" | "age";
export const attributeNames: Name[] = ["email", "role", "isActive", "age"];

/** The attributes a controller names: at least one of them, in any order. */
export const named = fc
  .subarray(attributeNames, { minLength: 1 })
  .map((names) => names as [Name, ...Name[]]);
