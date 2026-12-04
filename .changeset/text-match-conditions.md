---
"@forestfuture/arbor": minor
---

Add text conditions: `contains`, `startsWith` and `endsWith` match part of a text attribute, with every character of their text matched literally, on every database. They ignore case by default, and `{ caseSensitive: true }` matches as `=` does on the column. `eq(value, { caseSensitive: false })` finds a value, or any value of a list, whatever its case; on an enum attribute, it finds the value whose name or stored text it gives in any case. Ignoring case lowercases both sides with the database's `lower()`, which folds only ASCII letters on SQLite and D1.
