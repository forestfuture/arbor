---
"@forestfuture/arbor": minor
---

`validates` types `comparison` and `numericality` by the attribute's declared type, so three mistakes that compiled and then failed on every `save()` are compile errors. A number bound on a `string`, `uuid`, `date` or `time` attribute, which threw `TypeError`, is refused, while a `decimal` still takes numbers and decimal text. `numericality` on an attribute that isn't an integer, real or decimal, which always failed with `notANumber`, is refused. `comparison` on a `boolean`, `json` or `binary` attribute, which threw, is refused. Enum attributes and custom types are typed by their values, as before.

`ValidationOptions` takes the attribute's spec as a fourth type parameter. Rules typed apart from the call, as `ValidationOptions<Record>` or `ValidationOptions<Record, Context>`, and then passed to `validates` may no longer compile, even with only `presence: true`, since their `comparison` and `numericality` are typed for any attribute. Write such rules inline in the `validates` call, or give `ValidationOptions` the attribute's value and spec as its third and fourth type parameters.
