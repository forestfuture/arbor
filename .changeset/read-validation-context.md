---
"@forestfuture/arbor": patch
---

A record reads the context it's being validated in from `validationContext`: the context given to `isValid`, `save` or `saveOrThrow`, as given (one name, or a list), or else `"create"` while it's new and `"update"` once it's saved. It's `undefined` while the record isn't being validated, such as in `beforeSave`. A rule's `if` and a validation callback can read it to combine a context with another condition. An attribute can no longer be named `validationContext`.
