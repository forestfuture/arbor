---
"@forestfuture/arbor": patch
---

An app that emits declarations (`declaration: true` or `composite: true`) can now compile the schema file `arbor schema` writes and the base class that holds it. TypeScript reported that the schema’s type “cannot be named without a reference to `SchemaAdapter`” (TS2883, or TS2742 before TypeScript 7), because only `/adapter` exported that type. The main entry exports it too now, so you can remove an `import type {} from "@forestfuture/arbor/adapter"` added to work around it.
