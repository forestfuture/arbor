---
"@forestfuture/arbor": patch
---

`findOrCreateBy`, `findOrCreateByOrThrow` and `findOrInitializeBy` cast their attributes before the find, so a value the attribute can't take, such as `"abc"` for an integer, throws a `TypeError` before anything is sent, as `createOrFindBy` already did. A number given for a string attribute now throws even when a row holds its digits, since the new record couldn't take it. A `column()` or `incoming()` given to them now says to give the value itself.
