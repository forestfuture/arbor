---
"@forestfuture/arbor": patch
---

`arbor schema` on D1 and SQLite no longer reads a `TEXT` column as `json` when its `json_valid` check sits in a SQL comment, such as `settings TEXT -- CHECK (json_valid(settings))`. SQLite keeps a table's comments in its definition, and a commented-out check doesn't make SQLite reject invalid JSON, so the column now reads as a `string`.
