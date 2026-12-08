---
"@forestfuture/arbor": patch
---

A generated Model's override with a key its type can't have is a compile error. An override that gives its `type` and has `precision` or `scale` on anything but a `decimal`, or `secureToken` or `securePassword` on anything but a `string`, is refused on the Model's `static attributes`; some of these compiled and threw `InvalidModel` when the Model was first used. So is a secure token that's `readonly`. The Model's interface in `src/db/schema.ts` refuses the same keys by the type the override makes, its own or the generated one, along with a misspelled key such as `nul: false`, and its message names the attribute and the key. An override of only a decimal's `precision` and `scale`, with no `type`, compiles now.
