---
"@forestfuture/arbor": patch
---

The MySQL guide says what to do when `mysql2` 3.26 or later refuses to fetch the server's RSA public key over a connection without TLS, as a `caching_sha2_password` login can need. Arbor leaves that choice to your app and passes `mysql2`'s error on unchanged. In a Worker, pass `connect` a Pool of your own with `allowPublicKeyRetrieval: true`. On Node and Bun, use TLS for a remote server, or add `?allowPublicKeyRetrieval=true` to a local server's connection string.
