// Postgres's numbered placeholders; its SQL PostgresWriter writes.
import type { Dialect } from "@forestfuture/arbor/adapter";

export const postgres: Dialect = {
  placeholder: (index) => `$${index}`,
};
