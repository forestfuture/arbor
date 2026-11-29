---
"@forestfuture/arbor": patch
---

A scope named like a static that `Model` inherits, such as `signingSecret` or `generatesTokenFor`, now throws `InvalidModel` when the Model is first used, naming the scope, as a scope named like one of `Model`'s own statics already did. It used to be accepted and hide that static, so `Post.signingSecret(env)` built a Relation instead. An enum whose values give such a scope is refused the same way.
