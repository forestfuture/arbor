# The schema is read from the migrated local database

Supersedes ADR-0010's in-memory consequence (#681, #690).

ADR-0010 had `arbor schema` apply a project's migrations to a database of its own, in memory, and read the tables back: node:sqlite for D1 and PGlite for Postgres. That needed no server, but each database needed an in-memory form. MySQL has none, so on MySQL the command would have to create and drop a database on a real server. PGlite also differs from the Postgres an app runs against, so the Postgres plugin carried extension handling and a `schemaUrl` setting for the extensions PGlite lacks, and a migration that only D1 accepts failed node:sqlite (#72).

So every adapter's command plugin now reads the tables of the local database that `arbor migrate` has already migrated: D1's local copy in Wrangler's state, opened as `arbor console` opens it, and the Postgres entry's `url`. The remote database is never read. `arbor migrate` writes the schema after a local run that applied something, so the file follows the database. The command creates no database anywhere, so PGlite, its extension handling, `schemaUrl` and D1's in-memory reader are gone.

Keeping the in-memory readers for D1 and Postgres, and reading the migrated database only where no in-memory form exists, was rejected: the schema's source would differ by adapter, and the readers would still drift from the databases apps run against.

## Consequences

- **The local database must be migrated first.** A missing or unreachable database is refused, saying to run `arbor migrate` or start the server. Migrations in the folder that the database hasn't applied are refused by name, with `Run arbor migrate first`. A fresh clone has no tables until `arbor migrate` runs.
- **The file shows the database's real state.** Migrations the database has applied that aren't in the folder, from another branch say, don't stop it: the schema includes what they did, with a note naming them. A column added by hand shows up too.
- **`arbor g model` doesn't write the schema.** It writes the migration and the Model, then says to run `arbor migrate`, which writes the schema. Until then the new Model has no attributes in TypeScript.
- **`--watch` watches Model files only,** since a migration changes the schema through `arbor migrate`.
- **The per-table "last changed by" comment is gone.** It came from applying migrations one at a time. The header names the latest migration the database has applied instead, and the header is left out of the fingerprint, so `--check` still compares only the tables and the Models.
- **CI migrates before it checks.** `arbor migrate --check` migrates a fresh local database, then fails if the committed schema is out of date, writing nothing.
- **Local databases are read one at a time.** Two D1 databases share Wrangler's local state, which it locks.
- **The schema-reading tests run against real databases:** Miniflare's D1 and a Postgres server, under each adapter's integration project.
- **A dump that can rebuild a database is out of scope** (#682).
