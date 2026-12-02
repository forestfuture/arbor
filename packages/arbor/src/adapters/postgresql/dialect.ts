// Postgres has no byte limit of its own; its SQL PostgresWriter writes.
import type { Dialect } from "@forestfuture/arbor/adapter";

export const postgres: Dialect = {};
