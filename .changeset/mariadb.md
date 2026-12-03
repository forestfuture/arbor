---
"@forestfuture/arbor": patch
---

The `/mysql` entry also runs on MariaDB 10.11 and later. A Database asks the server for its `VERSION()` when it first connects, and writes MariaDB's SQL from then on, so the same binding and `connect` serve either server; until then, `toSql()` shows MySQL's SQL. On MariaDB a plain insert returns its rows with `RETURNING`, so a bulk insert whose keys MariaDB generates returns them, while an upsert's rows are still read back by their keys. A `JSON` column there is `LONGTEXT`, which keeps the text you wrote and compares as text, and a failed `CHECK` constraint (error 4025) is a `CheckViolation`. For adapters, a `Driver` may name the writer its server needs with an optional `writer()`, and `/adapter` exports `MariadbWriter`.
