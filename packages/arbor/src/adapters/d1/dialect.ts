// D1's dialect, now empty: its byte limit is on its Adapter, and its SQL is SQLite's, which SqliteWriter writes.
import type { Dialect } from "@forestfuture/arbor/adapter";

export const sqlite: Dialect = {};
