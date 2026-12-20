# A database can keep its datetimes as Unix times

Extends ADR-0010 and ADR-0027 (#915, #916).

Some D1 and SQLite databases keep every timestamp as an `INTEGER` of Unix time, as Drizzle's `timestamp` and `timestamp_ms` modes write them. Arbor reads a column's type from the database, and an `INTEGER` column doesn't say it holds a time. So each one needed a `storage` override in its Model, the generators wrote `DATETIME` columns that drifted from the old ones, and a bare `Date` in a fragment had to be written `column(…).value(date)`.

So a database's entry in `arbor.jsonc` can say `"datetimeStorage": "unixSeconds"` or `"unixMilliseconds"`, once. `arbor schema` then reads each `INTEGER` column named `…_at` as a datetime kept that way. The generators write datetimes, the timestamps included, as columns declared `UNIX_S` or `UNIX_MS`. The reader takes a column declared that way as a Unix time whatever its name, with or without the setting. The generated schema carries the setting, which is how it reaches a Worker that can't read `arbor.jsonc`. A bare `Date` in a fragment of that schema's Models binds as the Unix time. Better Auth's runtime Models take it from `arborAdapter`'s `datetimeStorage` or the generated schema.

`UNIX_MS` and `UNIX_S` contain none of SQLite's affinity substrings (`INT`, `CHAR`, `CLOB`, `TEXT`, `BLOB`, `REAL`, `FLOA`, `DOUB`), so the column has NUMERIC affinity and an integer stays an integer. `TIMESTAMP_MS` was rejected: Arbor already reads `TIMESTAMP` as ISO text, and the two would read alike. `INTEGER_MS` was rejected too: it works, but it looks like a plain integer. Detecting a Unix time from a column's values was rejected because an empty table has none, and a count can look like a time.

## Consequences

- **The type names are permanent.** A migration a user keeps declares `UNIX_MS` for good, so the reader must read it in every later version. Renaming it would mean reading both names.
- **The setting is for D1 and SQLite only.** Postgres and MySQL keep a datetime in a timestamp type of their own. Each command plugin says whether it reads the setting, and the command refuses it on one that doesn't.
- **The `…_at` rule is a convention.** An `INTEGER` `…_at` column that holds a count reads as a time. Its Model's override sets it back with `{ type: "integer" }`, which drops the generated `storage`. A Unix-time column with another name takes a `storage` override, or a `UNIX_MS` type in a later migration.
- **A bare `Date` has one form per database.** With the setting, the guard that refused a bare `Date` beside an integer-stored column (#149) now refuses one beside any column that isn't a datetime kept as that Unix time, such as an ISO `datetime` or a `date`. A Date inside an expression, where the guard can't see a column, binds as the Unix time.
- **A Model's override can't turn a Unix-time column back into ISO text.** A key left `undefined` changes nothing, so no `storage` value means ISO text. No one needs it yet, since an ISO column is declared `DATETIME` or `TEXT` and the setting never claims it.
- **`npx auth generate` refuses a mismatch.** When `arborAdapter` keeps datetimes another way than `arbor.jsonc` says, it says which to set rather than write columns its Models can't read.
