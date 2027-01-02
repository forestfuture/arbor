---
"@forestfuture/arbor": patch
---

Security: keep an owner’s key on the records it makes when an alias of the foreign key is given. With `shop: { aliasOf: "shopId" }`, `shop.items().create({ shop: 2 })` made an item of shop 2. On D1 and SQLite, so did an alias in `where` or `createWith` before a `create`, `insert`, or `upsert`, and such an `upsert` could update shop 2’s rows; on Postgres and MySQL most of those failed. The owner’s key now wins, as it already did over `shopId` itself, and so does a polymorphic association’s type. Update if your app has an alias of a foreign key and takes its value from a request.

A value given by an alias now also replaces one given earlier by the attribute’s own name, and the other way around: `where({ title: "a" }).where({ name: "b" }).create()` stores “b” when `title` is an alias of `name`, where it stored “a”.
