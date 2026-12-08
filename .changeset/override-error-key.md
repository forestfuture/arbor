---
"@forestfuture/arbor": patch
---

The compile error for a generated Model's override that gives its `type` and has a key the type can't have, such as `{ type: "string", precision: 2 }` or `{ type: "boolean", secureToken: true }`, names the key, where TypeScript's message on the Model's `static attributes` could name another one, such as `generateId` or `virtual`. Keys that can't go together in an override, such as a `default` beside `generateId: true`, `readonly` beside a secure token, or `enum` beside `virtual: true`, are refused on the Model's interface in `src/db/schema.ts` instead of on its `static attributes`, and that message names the key.
