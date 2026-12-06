---
"@forestfuture/arbor": patch
---

On MySQL and MariaDB, a `real` attribute, `pluck` and a calculation read every `DOUBLE` and `FLOAT` exactly. mysql2's own parser read some numbers with 16 digits a digit off, such as `984.1509887336941` as `984.150988733694`, though MySQL sent every digit. The adapter now reads such a column as the number its text says.
