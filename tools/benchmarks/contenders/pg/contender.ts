// Raw `pg`, the baseline: the SQL an app would write by hand, on the driver every contender uses.
import pg from "pg";
import type { OpenContender } from "../../harness/contender.ts";

const post = `id, author_id AS "authorId", title, body, published, created_at AS "createdAt"`;
const author = `id, name, email, created_at AS "createdAt"`;

const comment = `id, post_id AS "postId", body, created_at AS "createdAt"`;

type Row = Record<string, unknown>;

/** Adds each parent's rows to it as `name`: those whose `key` holds its id. */
function attach(parents: Row[], name: string, rows: Row[], key: string): void {
  const byParent = new Map<unknown, Row[]>(parents.map(({ id }) => [id, []]));
  for (const row of rows) byParent.get(row[key])?.push(row);
  for (const parent of parents) parent[name] = byParent.get(parent["id"]);
}

/** 50 authors, their posts and those posts' comments: a query for each, joined here by key. */
async function loadTwoLevels(pool: pg.Pool, after: number): Promise<Row[]> {
  const { rows: authors } = await pool.query<Row>(
    `SELECT ${author} FROM authors WHERE id > $1 ORDER BY id LIMIT 50`,
    [after],
  );
  const { rows: posts } = await pool.query<Row>(
    `SELECT ${post} FROM posts WHERE author_id = ANY($1)`,
    [authors.map(({ id }) => id)],
  );
  const { rows: comments } = await pool.query<Row>(
    `SELECT ${comment} FROM comments WHERE post_id = ANY($1)`,
    [posts.map(({ id }) => id)],
  );
  attach(posts, "comments", comments, "postId");
  attach(authors, "posts", posts, "authorId");
  return authors;
}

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
      "load-two-levels": {
        queries: 3,
        run: ({ after }) => loadTwoLevels(pool, after),
      },
      insert: {
        queries: 1,
        async run({ name, email, createdAt }) {
          const { rows } = await pool.query(
            `INSERT INTO authors (name, email, created_at) VALUES ($1, $2, $3) RETURNING ${author}`,
            [name, email, createdAt],
          );
          return rows[0];
        },
      },
    },
    close: () => pool.end(),
  };
};
