// Drizzle on D1, with its SQL-like queries where one table is read, and its relational queries for associations.
//
// Written from https://orm.drizzle.team/docs/connect-cloudflare-d1, https://orm.drizzle.team/docs/select, https://orm.drizzle.team/docs/insert#returning
// and, for associations, version 1 of its relational queries, which 0.45 has. Its page is now about
// version 2, and version 1 is described at https://orm.drizzle.team/docs/singlestore/rqb.
import { and, asc, desc, eq, gt, lt } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { serve } from "../../../harness/d1/serve.ts";
import * as schema from "./schema.ts";
import { authors, posts } from "./schema.ts";

export default serve((binding) => {
  const db = drizzle(binding, { schema });
  return {
    operations: {
      "find-by-key": {
        queries: 1,
        roundTrips: 1,
        async run({ id }) {
          const [author] = await db.select().from(authors).where(eq(authors.id, id));
          return author;
        },
      },
      "filtered-page": {
        queries: 1,
        roundTrips: 1,
        run: async ({ before }) =>
          db
            .select()
            .from(posts)
            .where(and(eq(posts.published, true), lt(posts.createdAt, before)))
            .orderBy(desc(posts.createdAt))
            .limit(10)
            .offset(10),
      },
      "load-1000": {
        queries: 1,
        roundTrips: 1,
        run: async ({ after }) =>
          db.select().from(posts).where(gt(posts.id, after)).orderBy(asc(posts.id)).limit(1000),
      },
      "load-two-levels": {
        queries: 1,
        roundTrips: 1,
        run: async ({ after }) =>
          db.query.authors.findMany({
            where: gt(authors.id, after),
            orderBy: asc(authors.id),
            limit: 50,
            with: { posts: { with: { comments: true } } },
          }),
      },
      insert: {
        queries: 1,
        roundTrips: 1,
        async run(input) {
          const [author] = await db.insert(authors).values(input).returning();
          return author;
        },
      },
    },
  };
});
