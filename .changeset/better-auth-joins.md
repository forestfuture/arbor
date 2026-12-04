---
"@forestfuture/arbor": patch
---

With Better Auth's `advanced.database.joins` on, the Better Auth adapter now serves one-to-one joins itself. A list of members with their users, or of sessions with their users, is two queries whatever its length, where Better Auth's own fallback took one query per row. The joined Model's default scope applies, so a row it hides joins as `null`. Better Auth still reads a one-to-many join, such as a user's accounts, itself. For adapters, `/adapter` exports `asStored`, which marks conditions on keys read back from rows so `where` doesn't normalize them again.
