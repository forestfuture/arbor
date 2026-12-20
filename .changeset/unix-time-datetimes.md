---
"@forestfuture/arbor": patch
---

A D1 or SQLite database whose timestamps are Unix times can say so once, with `"datetimeStorage": "unixSeconds"` or `"unixMilliseconds"` on its entry in `arbor.jsonc`. `arbor schema` then reads each `INTEGER` column named `…_at` as a `Date` kept that way, so its Model needs no override; `arbor g` writes new datetimes and the timestamps as `UNIX_MS` (or `UNIX_S`) columns, which `arbor schema` reads as Unix times whatever their name; and a bare `Date` in an `sql` fragment of that database's Models binds as the Unix time, refused only beside a column kept another way.
