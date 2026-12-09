---
"@forestfuture/arbor": patch
---

`validates` types `comparison` and `numericality` by the attribute's declared type, so three mistakes that compiled and then failed on every `save()` are compile errors. A number bound on a `string`, `uuid`, `date` or `time` attribute, which threw `TypeError`, is refused, while a `decimal` still takes numbers and decimal text. `numericality` on an attribute that isn't an integer, real or decimal, which always failed with `notANumber`, is refused. `comparison` on a `boolean`, `json` or `binary` attribute, which threw, is refused. Enum attributes and custom types are typed by their values, as before. `ValidationOptions` takes the attribute's spec as a fourth type parameter, whose default keeps the earlier types.
