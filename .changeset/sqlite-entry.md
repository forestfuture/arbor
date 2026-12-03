---
"@forestfuture/arbor": minor
---

Add the `/sqlite` entry, for a SQLite file on Node.js 24.16 or later (26.1 on Node 26) or Bun, through the built-in `node:sqlite`. An older Node.js is refused, naming its version, since its `node:sqlite` cuts a text value at its first NUL when it reads it. `connect` takes a path, `":memory:"`, a `file:` URL, or an open `DatabaseSync`, and `sqlite({ binding: "DATABASE_URL" })` reads the file's path from that environment variable, so statics need no `withDatabase`. Files the library opens use WAL and wait up to 5 seconds for a lock. A batch runs in one `BEGIN IMMEDIATE` transaction, and an integer past `Number.MAX_SAFE_INTEGER` throws a `TypeError` rather than reading wrong. For adapters, `/adapter` exports `sqliteConstraintFailure` and `sqliteMissingTable`, which read SQLite's constraint and missing-table errors.
