// D1's placeholders and its byte limit; its SQL is SQLite's, which SqliteWriter writes.
import type { Dialect } from "@forestfuture/arbor/adapter";

export const sqlite: Dialect = {
  placeholder: () => "?",
  // D1 caps a string or BLOB at 2,000,000 bytes, a bound one too (#392).
  maxValueBytes: 2_000_000,
};
