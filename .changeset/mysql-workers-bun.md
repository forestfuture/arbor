---
"@forestfuture/arbor": patch
---

The `/mysql` entry runs in a Worker through a Hyperdrive binding, and on Bun. In a Worker, `connect(env.HYPERDRIVE)` opens the request's database, and a Model whose binding names the Hyperdrive binding finds it with nothing to set up. The Worker needs `nodejs_compat`, and the adapter's connections there set mysql2's `disableEval`, since Workers refuse code made from strings. A Pool you pass to `connect` in a Worker needs it too. Hyperdrive caches reads, and a write doesn't clear them. The MySQL guide page says how to turn caching off.
