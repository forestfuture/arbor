# A database can keep its datetimes as Unix times

Extends ADR-0010 and ADR-0027 (#915).

Some D1 and SQLite databases keep every timestamp as an `INTEGER` of Unix time, as Drizzle's `timestamp` and `timestamp_ms` modes write them. Arbor reads a column's type from the database, and an `INTEGER` column doesn't say it holds a time. So each one needed a `storage` override in its Model, the generators wrote `DATETIME` columns that drifted from the old ones, and a bare `Date` in a fragment had to be written `column(…).value(date)`.

So a database's entry in `arbor.jsonc` can say `"datetimeStorage": "unixSeconds"` or `"unixMilliseconds"`, once. `arbor schema` then reads each `INTEGER` column named `…_at` as a datetime kept that way. The generators write datetimes, the timestamps included, as `INTEGER`, and note one not named `…_at`, saying to rename it or add the override. The generated schema carries the setting, which is how it reaches a Worker that can't read `arbor.jsonc`. A bare `Date` in a fragment of that schema's Models binds as the Unix time. Better Auth's runtime Models take it from `arborAdapter`'s `datetimeStorage` or the generated schema.

Marking a Unix-time column in its declared type was rejected (#916). The generators would have written an invented type such as `UNIX_MS`, which SQLite accepts with NUMERIC affinity, and the reader would have read it as a Unix time whatever the column's name. But no database or other tool knows the name, a migration a user keeps would declare it for good, and every later Arbor would have to keep reading it. A name-based rule needs nothing stored, so it can change or go away like any other code. Its cost is an override, or a `…_at` name, for a Unix-time column named otherwise.

## Consequences

- **The setting is for D1 and SQLite only.** Postgres and MySQL keep a datetime in a timestamp type of their own. Each command plugin says whether it reads the setting, and the command refuses it on one that doesn't.
- **The `…_at` rule is a convention.** An `INTEGER` `…_at` column that holds a count reads as a time. Its Model's override sets it back with `{ type: "integer" }`, which drops the generated `storage`. A Unix-time column with another name takes a `storage` override.
- **Nothing in the database marks a Unix-time column.** The setting can be removed without a migration. Other tools see plain integers.
- **A bare `Date` has one form per database.** With the setting, the guard that refused a bare `Date` beside an integer-stored column (#149) now refuses one beside any column that isn't a datetime kept as that Unix time, such as an ISO `datetime` or a `date`. A Date inside an expression, where the guard can't see a column, binds as the Unix time.
- **A Model's override can't turn a Unix-time column back into ISO text.** A key left `undefined` changes nothing, so no `storage` value means ISO text. No one needs it yet, since an ISO column is declared `DATETIME` or `TEXT` and the setting never claims it.
- **`npx auth generate` refuses a mismatch.** When `arborAdapter` keeps datetimes another way than `arbor.jsonc` says, it says which to set rather than write columns its Models can't read.
