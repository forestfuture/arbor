// Raw `pg`, the baseline: the SQL an app would write by hand, on the driver every contender uses.
import pg from "pg";
import type { OpenContender } from "../../harness/contender.ts";

const post = `id, author_id AS "authorId", title, body, published, created_at AS "createdAt"`;
const author = `id, name, email, created_at AS "createdAt"`;

export const open: OpenContender = (url) => {
  const pool = new pg.Pool({ connectionString: url });
  return {
    operations: {
      "find-by-key": {
        queries: 1,
        async run({ id }) {
          const { rows } = await pool.query(`SELECT ${author} FROM authors WHERE id = $1`, [id]);
          return rows[0];
        },
      },
      "filtered-page": {
        queries: 1,
        async run({ before }) {
          const { rows } = await pool.query(
            `SELECT ${post} FROM posts WHERE published = $1 AND created_at < $2
             ORDER BY created_at DESC LIMIT 10 OFFSET 10`,
            [true, before],
          );
          return rows;
        },
      },
      "load-1000": {
        queries: 1,
        async run({ after }) {
          const { rows } = await pool.query(
            `SELECT ${post} FROM posts WHERE id > $1 ORDER BY id LIMIT 1000`,
            [after],
          );
          return rows;
        },
      },
    },
    close: () => pool.end(),
  };
};
