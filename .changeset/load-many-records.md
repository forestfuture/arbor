---
"@forestfuture/arbor": patch
---

Loading many records takes less time on every database, with the largest gain on Postgres when they have `timestamptz` columns and the session’s time zone is UTC.
