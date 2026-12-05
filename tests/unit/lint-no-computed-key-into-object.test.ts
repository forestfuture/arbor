import noComputedKeyIntoObject from "../../scripts/lint/no-computed-key-into-object.mjs";
import { ruleTester } from "../support/rule-tester.ts";

// The library doesn't copy keys into an object literal by assignment, where a `__proto__` key
// sets its prototype instead (#122, #433, #473).
ruleTester.run("no-computed-key-into-object", noComputedKeyIntoObject, {
  valid: [
    "const row = Object.fromEntries(entries);",
    "const row = new Map(); row.set(name, value);",
    "const row = Object.create(null); row[name] = value;",
    // A literal key is one the code names.
    "const row = {}; row['label'] = value;",
    "const row = {}; row[0] = value;",
    "const row = {}; row.label = value;",
    // A list's index, or an object lint can't follow, such as a parameter's.
    "const rows = []; rows[index] = value;",
    "function fill(row: object) { row[name] = value; }",
    // Reading a key copies nothing.
    "const row = {}; const held = row[name];",
  ],
  invalid: [
    {
      name: "a const object literal",
      code: "const row = {}; row[name] = value;",
      errors: [{ messageId: "computedKeyIntoObject", data: { name: "row" } }],
    },
    {
      name: "a let, typed, inside a loop",
      code: "let row: Record<string, unknown> = {}; for (const [name, value] of entries) row[name] = value;",
      errors: [{ messageId: "computedKeyIntoObject", data: { name: "row" } }],
    },
    {
      name: "an object literal with keys of its own, cast to another type",
      code: "const row = { id: 1 } as Row; row[name] = value;",
      errors: [{ messageId: "computedKeyIntoObject", data: { name: "row" } }],
    },
    {
      name: "an assignment that combines",
      code: "const counts = {}; counts[name] ??= 0; counts[name] += 1;",
      errors: [
        { messageId: "computedKeyIntoObject", data: { name: "counts" } },
        { messageId: "computedKeyIntoObject", data: { name: "counts" } },
      ],
    },
    {
      name: "a key read from a member",
      code: "const row = {}; row[column.name] = value;",
      errors: [{ messageId: "computedKeyIntoObject", data: { name: "row" } }],
    },
  ],
});
