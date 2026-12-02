---
"@forestfuture/arbor": patch
---

`arbor console` on Postgres and SQLite sets the binding's environment variable to the database it opened while it runs, and puts it back after. A Model's statics read that variable first, so with `DATABASE_URL` set to another database, `npx arbor console --remote` on Postgres queried the local database. It now queries the remote one.
