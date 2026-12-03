---
"@forestfuture/arbor": patch
---

The `arbor` command on D1 no longer refuses Node.js before 22.13 (23.4 on Node.js 23) for `node:sqlite`, which it stopped using when `arbor schema` began reading the migrated local database. It now needs Node.js 22.5 or later, as on every adapter, and a version your project's Wrangler supports. Wrangler 4.161 needs 22.12 or later.
