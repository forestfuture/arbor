---
"@forestfuture/arbor": minor
---

An attribute's `default` is type-checked against the attribute. It returns a value of the attribute's type, or `null` when the attribute is nullable, so `{ type: "integer", default: () => "free" }` no longer compiles, and neither does a default returning `undefined`. An enum's default returns a string, one of its names, and a `json` attribute's may return anything. A generated Model's override is checked the same way, against the override's own `type` or else the generated attribute's, and TypeScript reports a mismatch on the Model's interface in `src/db/schema.ts`.
