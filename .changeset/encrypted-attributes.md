---
"@forestfuture/arbor": patch
---

Attributes can be kept encrypted in the database. Declare `ssn: { encrypted: true }`, or `email: { encrypted: { deterministic: true } }` for one that conditions can match, and set `ARBOR_ENCRYPTION_KEY`. Return a list of keys from `static encryptionKey(env)` to rotate the key, for both kinds, and call `record.encrypt()` to encrypt a row again under the newest one. `allowUnencrypted: true` reads the rows written before an attribute was encrypted. A Worker needs Node.js compatibility to encrypt.
