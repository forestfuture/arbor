// The raw D1 binding, the baseline: the SQL an app would write by hand.
//
// Written from https://developers.cloudflare.com/d1/worker-api/prepared-statements/ and, for sending
// queries together, https://developers.cloudflare.com/d1/worker-api/d1-database/#batch.
import type { D1Database } from "@cloudflare/workers-types";
import { serve } from "../../../harness/d1/serve.ts";

const post = `id, author_id AS "authorId", title, body, published, created_at AS "createdAt"`;
const author = `id, name, email, created_at AS "createdAt"`;
const comment = `id, post_id AS "postId", body, created_at AS "createdAt"`;

type Row = Record<string, unknown>;

// SQLite has no dates or booleans, so an app makes them itself.
const withDate = (row: Row): Row => ({ ...row, createdAt: new Date(row["createdAt"] as string) });
const asPost = (row: Row): Row => ({ ...withDate(row), published: row["published"] === 1 });

/** Adds each parent's rows to it as `name`: those whose `key` holds its id. */
function attach(parents: Row[], name: string, rows: Row[], key: string): void {
  const byParent = new Map<unknown, Row[]>(parents.map(({ id }) => [id, []]));
  for (const row of rows) byParent.get(row[key])?.push(row);
  for (const parent of parents) parent[name] = byParent.get(parent["id"]);
}

/**
 * 50 authors, their posts and those posts' comments, in one round trip: each query finds its
 * parents with a subquery, since D1 binds 100 values at most and there are 500 posts.
 */
async function loadTwoLevels(db: D1Database, after: number): Promise<Row[]> {
  const authorIds = "SELECT id FROM authors WHERE id > ? ORDER BY id LIMIT 50";
  const postIds = `SELECT id FROM posts WHERE author_id IN (${authorIds})`;
  const [authorRows, postRows, commentRows] = await db.batch<Row>([
    db.prepare(`SELECT ${author} FROM authors WHERE id > ? ORDER BY id LIMIT 50`).bind(after),
    db.prepare(`SELECT ${post} FROM posts WHERE author_id IN (${authorIds})`).bind(after),
    db.prepare(`SELECT ${comment} FROM comments WHERE post_id IN (${postIds})`).bind(after),
  ]);
  const authors = authorRows!.results.map(withDate);
  const posts = postRows!.results.map(asPost);
  attach(posts, "comments", commentRows!.results.map(withDate), "postId");
  attach(authors, "posts", posts, "authorId");
  return authors;
}

export default serve((db) => ({
  operations: {
    "find-by-key": {
      queries: 1,
      roundTrips: 1,
      async run({ id }) {
        const row = await db
          .prepare(`SELECT ${author} FROM authors WHERE id = ?`)
          .bind(id)
          .first<Row>();
        return row && withDate(row);
      },
    },
    "filtered-page": {
      queries: 1,
      roundTrips: 1,
      async run({ before }) {
        const { results } = await db
          .prepare(
            `SELECT ${post} FROM posts WHERE published = 1 AND created_at < ?
             ORDER BY created_at DESC LIMIT 10 OFFSET 10`,
          )
          .bind(before.toISOString())
          .all<Row>();
        return results.map(asPost);
      },
    },
    "load-1000": {
      queries: 1,
      roundTrips: 1,
      async run({ after }) {
        const { results } = await db
          .prepare(`SELECT ${post} FROM posts WHERE id > ? ORDER BY id LIMIT 1000`)
          .bind(after)
          .all<Row>();
        return results.map(asPost);
      },
    },
    "load-two-levels": {
      queries: 3,
      roundTrips: 1,
      run: ({ after }) => loadTwoLevels(db, after),
    },
    insert: {
      queries: 1,
      roundTrips: 1,
      async run({ name, email, createdAt }) {
        const row = await db
          .prepare(
            `INSERT INTO authors (name, email, created_at) VALUES (?, ?, ?) RETURNING ${author}`,
          )
          .bind(name, email, createdAt.toISOString())
          .first<Row>();
        return row && withDate(row);
      },
    },
  },
}));
