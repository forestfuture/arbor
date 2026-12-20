---
"@forestfuture/arbor": patch
---

`arbor migrate --mark-applied` records pending migrations as applied without running them, for an app switching from Drizzle or Prisma whose database already ran them. It works locally and with `--remote`, on every database: on D1 it writes Wrangler's own record, so `wrangler d1 migrations apply` skips them too. `arbor schema`'s refusals now point the way in a Drizzle or Prisma project: pending migrations name `--mark-applied`, and a schema file in the way says to move Drizzle's schema aside.
