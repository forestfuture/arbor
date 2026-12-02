// Postgres's numbered placeholders, and the SQL that wraps a bulk removal: its counted removal; the rest of its SQL PostgresWriter writes.
import type { Dialect } from "@forestfuture/arbor/adapter";

export const postgres: Dialect = {
  placeholder: (index) => `$${index}`,
  /**
   * The removal returns a row for each row it removed, which the counters' UPDATEs count, and the
   * statement selects how many as `removed`: a COUNT sent before it could miss a row another
   * request commits in between, on a snapshot of its own (#61).
   */
  countedRemoval(removal, decrements) {
    const counted = decrements("(SELECT COUNT(*) FROM removed)");
    const ctes = counted.map(({ sql }, index) => `counted${index} AS (${sql})`);
    return {
      sql: `WITH removed AS (${removal.sql} RETURNING 1), ${ctes.join(", ")} SELECT COUNT(*) AS removed FROM removed`,
      params: [...removal.params, ...counted.flatMap(({ params }) => params)],
      model: removal.model,
    };
  },
};
