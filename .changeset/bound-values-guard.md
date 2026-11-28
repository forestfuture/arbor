---
"@forestfuture/arbor": patch
---

A statement that would bind more values than its database takes in one, such as D1's 100, now throws `TooManyBoundValues` before anything in its batch is sent, rather than failing with D1's `too many SQL variables`. On D1 that happens to an upsert whose `onDuplicate` values take a wide Model's row past the limit, or to an `sql` fragment with many values.
