---
"@forestfuture/arbor": minor
---

Signed ids and tokens are signed with `ARBOR_SIGNING_SECRET`, and `SECRET_KEY_BASE` is no longer read. Before you deploy, set `ARBOR_SIGNING_SECRET` to the same value, so that the links and tokens you’ve sent still work: in a Worker with `npx wrangler secret put ARBOR_SIGNING_SECRET`, or as an environment variable on Node.js and Bun. Without it, making or checking a token throws `InvalidModel`. To keep the old name, override `static signingSecret(env)` to return `env.SECRET_KEY_BASE`. [Upgrading](https://arbor.forestfuture.dev/upgrading) has the steps, and what to do if you have no copy of the value.
