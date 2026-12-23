---
"@forestfuture/arbor": patch
---

Loading many records takes less time. On Postgres, a `timestamptz` read in a session on UTC becomes a `Date` in one step, not two; a session in another time zone reads as before. On every database, a record’s `afterFind` and `afterInitialize` callbacks are found once for its Model, not again for each record.
