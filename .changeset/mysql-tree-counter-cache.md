---
"@forestfuture/arbor": patch
---

Keep a counter cache on the records’ own table on MySQL and MariaDB, as a tree’s nodes keep how many children each has. Destroying a child, or giving it another parent, no longer throws “You can’t specify target table for update in FROM clause”.
