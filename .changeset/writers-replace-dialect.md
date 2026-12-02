---
"@forestfuture/arbor": minor
---

A writer for each family of databases writes the SQL, and `Dialect` is gone from `@forestfuture/arbor/adapter`. An `Adapter` names its `writer` in place of its `dialect`, and so does `DatabaseExecutor`. `/adapter` exports `SqlWriter`, `SqliteWriter` and `PostgresWriter`, with `Written`, `Out`, `RowsSource` and the SQL tree's types as `Tree`, so an adapter extends its family's writer, or `SqlWriter` for a new family. A writer writes its placeholders itself, in `placeholder(index)` (`?`, or `$1`), so `valueMark` is gone too; a statement written inside another goes through `statement(tree, out)`, which continues its numbering. `maxValueBytes` moves from the dialect onto the `Adapter`. An `Attribute` tells whether it's filtered, in `isFiltered`, and gives a value as it's bound, in `boundCell(cell)`. The SQL each statement sends doesn't change.
