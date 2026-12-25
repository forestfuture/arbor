---
"@forestfuture/arbor": patch
---

On D1, preloading a `hasMany` or `hasOne` no longer reads its rows a second time to sort them, when its foreign key has an index, its primary key is an integer and its scope has no order. Large preloads can be faster on MySQL and SQLite too.
