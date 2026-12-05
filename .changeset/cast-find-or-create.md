---
"@forestfuture/arbor": patch
---

`findOrCreateBy`, `findOrCreateByOrThrow` and `findOrInitializeBy` cast their attributes before the find, so a value the attribute can't take, such as `"abc"` for an integer, throws a `TypeError` before anything is sent, as `createOrFindBy` already did. A number given for a string attribute now throws even when a row holds its digits, since the new record couldn't take it. All five methods now refuse such a value even for a key a hasMany sets: `user.posts().findOrCreateBy({ userId: "abc" })` used to find nothing and then create a post with the owner's key, and `createOrFindBy` created it straight away. A `column()` or `incoming()` given to the three that find first now says to give the value itself, as `createOrFindBy` already did.
