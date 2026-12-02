---
"@forestfuture/arbor": minor
---

Breaking: `arbor schema` reads each database's migrated local copy instead of applying the migrations in memory: the local D1 in Wrangler's state, and the database a Postgres entry's `url` names. Run `npx arbor migrate` first; a pending migration is refused by name, and a migration the database has applied that isn't in the folder is noted. `arbor migrate` now writes the schema after a local run that applied something, takes `--out` and `--models`, and with `--check` fails if the committed schema is out of date instead of writing it, for CI. `arbor g model` and `g migration` no longer write the schema: they say to run `arbor migrate`. `--watch` watches the Model files only. The schema's header names the latest migration applied, in place of each table's "last changed by" comment. PGlite is no longer used, so it's no longer an optional peer dependency, and `schemaUrl` is no longer read: an entry that still sets it gets a note.
