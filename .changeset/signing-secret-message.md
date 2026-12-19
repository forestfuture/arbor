---
"@forestfuture/arbor": patch
---

The error for a missing signing secret says how to set `SECRET_KEY_BASE` where your app runs: with `wrangler secret put` in a Worker, or as an environment variable on Node.js and Bun.
