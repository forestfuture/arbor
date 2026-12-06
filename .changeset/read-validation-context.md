---
"@forestfuture/arbor": patch
---

A record reads the context it's being validated in from `validationContext`: the context given to `isValid`, `save` or `saveOrThrow`, as given (one name, or a list), or else `"create"` while it's new and `"update"` once it's saved. It's `undefined` while the record isn't being validated, such as in `beforeSave`. `record.isValidatingIn("signup")` checks for a context, in a rule's `if` or a validation callback: it's true when the record is validated in it or in a list holding it, so it finds one that `validationContext === "signup"` misses. An attribute can no longer be named `validationContext` or `isValidatingIn`.
