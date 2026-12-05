---
"@forestfuture/arbor": patch
---

A key named `__proto__` is kept as a key instead of being dropped. On `/sqlite`, an attribute stored in a column named `__proto__` reads its value, on node:sqlite and better-sqlite3 alike. `arbor schema` writes a column named `__proto__` as an attribute, which the Model then refuses by name at `db.model`, where before the column vanished without a word. In `arbor console`, a Model exported as `__proto__` is a name in scope like any other.
