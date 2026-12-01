// D1's placeholders, its byte limit, and its stale guard; the rest of its SQL is SQLite's, which SqliteWriter writes.
import { type Dialect, valueMark } from "@forestfuture/arbor/adapter";

export const sqlite: Dialect = {
  placeholder: () => "?",
  // D1 caps a string or BLOB at 2,000,000 bytes, a bound one too (#392).
  maxValueBytes: 2_000_000,
  // `changes()` is the write's, sent just before it in the batch. A JSON path that isn't one
  // fails the batch, and D1's message repeats it (#357).
  staleGuard: (write, marker) => [
    write,
    {
      sql: `SELECT json_extract('{}', CASE WHEN changes() = 0 THEN ${valueMark} ELSE '$' END) AS stale`,
      params: [marker],
      model: write.model,
    },
  ],
};
