---
"@forestfuture/arbor": patch
---

On MySQL and MariaDB, a `real` attribute, `pluck` and a calculation read every `DOUBLE` and `FLOAT` exactly, with any mysql2 version. mysql2 before 3.25.0 read some numbers with 16 digits a digit off, such as `984.1509887336941` as `984.150988733694`, though MySQL sent every digit.
