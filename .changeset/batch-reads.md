---
"@forestfuture/arbor": patch
---

On D1, reads started together, as in one `Promise.all`, now go in one `batch()`: one round trip instead of one each. A preload's and a page's queries join the batch. Each read still gets its own records, or its own error, and `onQuery` hears each as before. A read on its own goes straight to D1 with no wait, and a write is never batched with reads. `connect(env.DB, { batchReads: false })` sends each read on its own, and `withSession` takes the option too.
