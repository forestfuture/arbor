---
"@forestfuture/arbor": patch
---

A generated Model's override that gives its `type` and a key the type can't have is a compile error that names the key. `{ type: "string", precision: 2 }` now names `precision` on the Model's `static attributes`, where TypeScript's message could name another key, such as `generateId`. Keys that can't go together are refused on the Model's interface in `src/db/schema.ts` instead, and that message names the key too. Those are a `default` beside `generateId: true`, `readonly` beside a secure token, and `generateId`, `storage`, `enum` or `readonly` beside `virtual: true`.
