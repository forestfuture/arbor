---
"@forestfuture/arbor": patch
---

`arbor console --sandbox` opens a copy of your database, and discards every change when you leave. On D1 it copies the local database in `.wrangler/state`, and on SQLite the database's file. With `--remote` on D1, it exports the remote database with your project's Wrangler and opens a local copy of the export, so nothing you do reaches Cloudflare; the export blocks the remote database while it runs. The prompt says `sandbox>`. PostgreSQL and MySQL refuse `--sandbox` for now.
