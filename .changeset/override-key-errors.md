---
"@forestfuture/arbor": patch
---

A generated Model's override with a key its type can't have is a compile error that names the attribute and the key. `precision` or `scale` on anything but a `decimal`, and `secureToken` or `securePassword` on anything but a `string`, are refused on the Model's `static attributes`, where some compiled and threw `InvalidModel` when the Model was first used, and others failed only with an error on the generated interface that named neither. A misspelled key, such as `nul: false`, is refused on the Model's interface in `src/db/schema.ts`.
