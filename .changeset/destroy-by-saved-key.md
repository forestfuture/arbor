---
"@forestfuture/arbor": patch
---

Keep a destroy to the owner’s own records. Two cases reached others’:

- When an owner’s key had an unsaved change, destroying it applied `dependent` to the records of the new key, so another owner’s were destroyed, deleted, or nullified, its own were left behind, and a restriction could be passed. Every strategy now uses the saved key, as the owner’s own delete does, and so does a `hasOne` with `touch`.
- When an association’s `primaryKey` was `NULL` on the owner, such as `primaryKey: "slug"`, destroying it applied `dependent` to every record whose foreign key was `NULL`. Those belong to no owner, and now stay as they are.
