---
"@forestfuture/arbor": patch
---

On Postgres, `arbor migrate` and `arbor schema` refuse a `schema_migrations` table without a `version` column, such as Wrangler's record of D1's migrations renamed with `migrations_table`, saying to rename it, where they used to fail on the missing column.
