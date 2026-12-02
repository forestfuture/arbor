---
"@forestfuture/arbor": minor
---

Add the `/sqlite` entry, for a SQLite file on Node.js 22.13 or later or Bun, through the built-in `node:sqlite`. `connect` takes a path, `":memory:"`, a `file:` URL, or an open `DatabaseSync`, and `sqlite({ binding: "DATABASE_URL" })` reads the file's path from that environment variable, so statics need no `withDatabase`. Files the library opens use WAL and wait up to 5 seconds for a lock. A batch runs in one `BEGIN IMMEDIATE` transaction, and an integer past `Number.MAX_SAFE_INTEGER` throws a `TypeError` rather than reading wrong. The `arbor` command doesn't support it yet. For adapters, `/adapter` exports `sqliteConstraintFailure` and `sqliteMissingTable`, which read SQLite's constraint and missing-table errors.
