---
"@forestfuture/arbor": patch
---

`Model.require(input, ...names)` takes untrusted input's named attributes as `permit` does, and requires each: one that's missing, `null` or blank throws the new `ParameterMissing`, whose `missing` lists them all, so an app can answer with a 400 before any query. `User.findOrCreateBy(User.require(await request.json(), "email"))` refuses an empty body, which `permit` would turn into `{}` and so the first user.
