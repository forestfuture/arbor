// Raw `pg`, the baseline: the SQL an app would write by hand, on the driver every contender uses.
import pg from "pg";
import type { OpenContender } from "../../harness/contender.ts";

const author = `id, name, email, created_at AS "createdAt"`;

export const open: OpenContender = (url, poolSize) => {
  const pool = new pg.Pool({ connectionString: url, max: poolSize });
  return {
    operations: {
      "find-by-key": {
        async run({ id }) {
          const { rows } = await pool.query(`SELECT ${author} FROM authors WHERE id = $1`, [id]);
          return rows[0];
        },
      },
    },
    close: () => pool.end(),
  };
};
