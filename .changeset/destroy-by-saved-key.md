---
"@forestfuture/arbor": patch
---

Destroy a record’s dependents by its saved key. When a record’s key had an unsaved change, destroying it deleted its own row but applied `dependent` to the records of the new key: another owner’s records were destroyed, deleted, or nullified, its own were left behind, and a restriction could be passed. Every `dependent` strategy now uses the key in the database, as the record’s own delete does. A `hasOne` with `touch` does too when its owner is destroyed.
