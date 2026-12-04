---
"@forestfuture/arbor": patch
---

On MySQL and MariaDB, `arbor g model Post user:references` against a key with a collation of its own, such as `VARCHAR(64) COLLATE utf8mb4_bin`, writes `user_id` with that collation too. Before, the database refused the migration's foreign key, since the two columns compared differently. The migration code an adapter's plugin calls can now also write indexes on several columns and a reference's `ON DELETE` action, for the coming Better Auth entry; `arbor g`'s syntax gives neither.
