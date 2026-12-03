---
"@forestfuture/arbor": minor
---

Arbor runs on MySQL 8.4 and later through its new `/mysql` entry, with your own `mysql2` 3.13 or later. Name the binding with `adapter: mysql({ binding: "DATABASE_URL" })`, and on Node a Model finds its database from that variable, or `connect` takes a connection string or your own Pool. MySQL has no `RETURNING`, so a written row is read back by its key in the write's transaction. A bulk insert whose keys MySQL generates resolves to no rows, and throws a `TypeError` when you give `returning`. An upsert matches on every unique index, so `uniqueBy` other than the primary key throws a `TypeError`. Text compares in each column's collation, which ignores case and accents by default. The `arbor` command doesn't migrate MySQL yet. For adapters, `/adapter` exports `boundValueAs`, and an `Adapter` names how its database takes a datetime with `datetimeText`.
