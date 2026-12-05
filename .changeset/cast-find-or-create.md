---
"@forestfuture/arbor": patch
---

`findOrCreateBy`, `findOrCreateByOrThrow` and `findOrInitializeBy` cast their attributes before the find, so a value the attribute can't take, such as `"abc"` for an integer, throws a `TypeError` before anything is sent, as `createOrFindBy` already did. A number given for a string attribute now throws even when a row holds its digits, since the new record couldn't take it. So does a key a hasMany sets, such as `user.posts().findOrCreateBy({ userId: "abc" })`, which used to find nothing and create a post with the owner's key. A `column()` or `incoming()` given to any of the five now says to give the value itself.
