---
"@forestfuture/arbor": patch
---

On D1, preloading a `hasMany` or `hasOne` with an integer primary key and no order in its scope reads each row once, not twice. Large preloads are faster on MySQL and SQLite too.
