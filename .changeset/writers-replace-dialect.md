---
"@forestfuture/arbor": minor
---

`@forestfuture/arbor/adapter` no longer exports `Dialect` or `valueMark`, and an `Adapter` no longer has a `dialect`. Each family of databases' writer writes its SQL, its placeholders included: an adapter names its writer, extending `SqliteWriter` or `PostgresWriter`, or `SqlWriter` for a new family, whose `placeholder(index)` writes the placeholder for the `index`th bound value (`?`, or `$1`). `maxValueBytes` moves from the dialect onto the `Adapter`. The SQL each statement sends doesn't change.
