---
"@forestfuture/arbor": patch
---

A scope named `then`, plain or one an enum gives, is now refused with a message saying it would make the Model's Relations awaitable. It used to call `then` the name of a Relation method or a Model static, which it isn't.
