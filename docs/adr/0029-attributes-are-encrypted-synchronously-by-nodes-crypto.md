# Attributes are encrypted synchronously, by Node's crypto

Extends ADR-0012 (#651).

An encrypted attribute is encrypted as its value is bound and decrypted as its row is read. Both happen in synchronous code: a query is compiled without awaiting, and a record's attributes are plain properties. Web Crypto, which every Worker has, is asynchronous only.

So the cipher is Node's `node:crypto`, loaded with `process.getBuiltinModule` when a value is first encrypted or decrypted, as `AsyncLocalStorage` is (ADR-0012). In workerd it needs Node.js compatibility: a `compatibility_date` of 2026-08-04 or later, or `nodejs_compat`. Without it, encrypting throws `ArborError` naming the setting, and an app that encrypts nothing never needs it. The key is read synchronously too, from `cloudflare:workers` or `process.env`.

Web Crypto was rejected. Every load, bulk write and condition would have needed an asynchronous step before it's compiled or after its rows arrive, for every Model, encrypted or not. Decrypting lazily, when an attribute is first read, would have made the attribute a promise. A cipher written in JavaScript was rejected too: it's slower, and a cipher is not something to write ourselves.

A value is encrypted with AES-256-GCM, under a key HKDF-SHA256 derives for its use. A deterministic value's nonce is an HMAC-SHA256 of the value, cut to 12 bytes, under a key of its own, so only equal values share one. A cell is `arbor1r.` or `arbor1d.` (the form's version, and whether it's random or deterministic), then the nonce, the ciphertext and the tag in base64url.

## Consequences

- **The form is permanent.** Rows depend on it, so a later form takes a new prefix, and this one is read for good. A test pins a ciphertext of each kind. Every `arbor<number><letters>.` prefix is reserved from the first release, so an older version throws for a later form's cell rather than taking it for plain text.
- **A later form needs keys of its own**, from new HKDF `info` strings. Adding associated data to the deterministic form under today's keys would use one nonce for two messages, which gives away GCM's authentication key.
- **Ciphertext isn't tied to its table, column or row.** Whoever can write to the database can copy one cell's over another's, so if the app shows people any encrypted attribute, they can read every other one under its key. Ciphertext saved as plain text, before its column is encrypted, decrypts afterwards too. An attribute's `context` (#1005) gives it keys of its own, which ties its ciphertext to whatever shares the context. It's the app's own name and not the column's, since a rename would otherwise make rows unreadable, and a condition on a deterministic attribute would find nothing without an error. The context is in HKDF's `info`, as `encrypted attribute <use> in <context>`, for the reason above. Tying it to its row would need the primary key before an insert makes one, and would break a renamed table or column.
- **Key services that answer asynchronously don't fit `encryptionKey`.** An app can fetch a key before its queries run (#1001).
- **Each value costs CPU time.** About 0.02 ms on a laptop, so a page of records is well within a Worker's limits, and a load of many thousands of encrypted values isn't free.
