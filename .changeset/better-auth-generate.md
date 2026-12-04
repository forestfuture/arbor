---
"@forestfuture/arbor": patch
---

`npx auth generate` now writes Better Auth's migration for `arbor migrate`. It compares Better Auth's tables with your migrated local database and writes only what's missing (tables, columns, and indexes) to `<timestamp>_better_auth.sql` in its migrations folder. That database is the one your Models' base class names, or else the first in `arbor.jsonc`. It never drops or changes what's there, and prints a note for a required column it can't fill and for a column whose type doesn't fit. Run `arbor migrate` first if migrations are pending, and leave out `--output`. For adapter plugins, the schema reader now gives each table's indexes, and `/cli` exports `localDatabase`.
