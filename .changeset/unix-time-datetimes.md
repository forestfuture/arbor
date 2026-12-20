---
"@forestfuture/arbor": patch
---

A D1 or SQLite database whose timestamps are Unix times can say so once, with `"datetimeStorage": "unixSeconds"` or `"unixMilliseconds"` on its entry in `arbor.jsonc`. `arbor schema` then reads each `INTEGER` column named `…_at` as a `Date` kept that way, so its Model needs no override. `arbor g` writes new datetimes and the timestamps as `UNIX_MS` (or `UNIX_S`) columns, which `arbor schema` reads as Unix times whatever their name. A bare `Date` in an `sql` fragment of that database's Models binds as the Unix time, and it's refused beside any column that isn't a datetime kept that way. An invalid `Date` there throws rather than binding.

Better Auth's tables follow it too. `arborAdapter({ datetimeStorage })` keeps the datetimes of the Models it builds as Unix times, or takes the setting from the generated schema your mapped Models are built on. `npx auth generate` writes `UNIX_MS` columns, and it refuses an adapter that keeps datetimes another way than `arbor.jsonc` says.
