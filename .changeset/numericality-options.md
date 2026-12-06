---
"@forestfuture/arbor": patch
---

`numericality` takes `equalTo`, `otherThan`, `in`, `odd` and `even`, and each bound can be a function of the record. `in` takes a range made by `between`: `numericality: { in: between(1, 10) }` fails a value outside it with "must be in 1..10". `odd` and `even` judge the value's whole part, so 3.5 is odd.
