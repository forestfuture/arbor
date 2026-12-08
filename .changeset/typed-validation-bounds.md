---
"@forestfuture/arbor": minor
---

A `comparison` or `numericality` bound is typed by the attribute it validates. On a number attribute, both take only numbers. In `comparison`, a datetime takes only Dates, and a string-valued attribute takes numbers or strings, since a decimal attribute's value is text that compares with either. A bound of another kind on a number attribute, or in `comparison` on a datetime, is a compile error. Before, it compiled and threw `TypeError` on every `save()`. An example is a function returning a decimal's text, `lessThan: (order) => order.cap`, on a `real` attribute. `ValidationOptions` takes the attribute's value as a third type parameter, whose default keeps the earlier bound types.
