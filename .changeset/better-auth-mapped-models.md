---
"@forestfuture/arbor": patch
---

`arborAdapter({ models: { user: User } })` now writes Better Auth's data through your own Models, so sign-up runs their validations, normalizations, and callbacks, and their default scopes apply to every query. A key Better Auth doesn't have, such as `users`, throws and lists the keys it has. Each mapped Model is checked when it's first used: it needs an attribute of a fitting type for each of Better Auth's fields, and a key named `id` that holds Better Auth's keys, and one `InvalidModel` names everything that doesn't fit. A failed validation reaches the person signing up as a 422 with its messages (`VALIDATION_ERROR`), where Better Auth answered "Failed to create user". The tables you don't map are served by Models built on your base class when every mapped Model shares it, so they use your database, your callbacks, and your `generateId`.
