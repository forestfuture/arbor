---
"@forestfuture/arbor": patch
---

The generators take a `text` column type for text of any length: `arbor g model Post body:text` writes `TEXT` on D1, SQLite, and Postgres, and `LONGTEXT` on MySQL and MariaDB, where a `string` column is `VARCHAR(255)`. A `text` column is a `string` attribute, and takes a default (`summary:text=none`). It can't have an index, since MySQL can't index one, so `:index` and `:unique` on it are refused, saying to use `string`. On MySQL and MariaDB, Better Auth's strings with no index are now `LONGTEXT` too, where they were `TEXT`, which holds 64 KB. `arbor schema` on MySQL now reads a `TEXT` column's string default, which MySQL keeps as an expression, when it's plain ASCII.
