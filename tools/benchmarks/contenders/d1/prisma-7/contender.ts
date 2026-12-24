// Prisma ORM 7 on its D1 driver adapter, with its defaults: an association is loaded with a query of its own.
//
// Written from https://www.prisma.io/docs/orm/v7/prisma-client/queries/crud, and from
// filtering-and-sorting, pagination and relation-queries beside it. For D1, from
// https://www.prisma.io/docs/guides/v7/deployment/cloudflare-d1.
import { PrismaD1 } from "@prisma/adapter-d1";
import { serve } from "../../../harness/d1/serve.ts";
import { PrismaClient } from "./generated/prisma/client.ts";

export default serve((db) => {
  const prisma = new PrismaClient({ adapter: new PrismaD1(db) });
  return {
    operations: {
      "find-by-key": {
        queries: 1,
        roundTrips: 1,
        run: ({ id }) => prisma.author.findUnique({ where: { id } }),
      },
      "filtered-page": {
        queries: 1,
        roundTrips: 1,
        run: ({ before }) =>
          prisma.post.findMany({
            where: { published: true, createdAt: { lt: before } },
            orderBy: { createdAt: "desc" },
            take: 10,
            skip: 10,
          }),
      },
      "load-1000": {
        queries: 1,
        roundTrips: 1,
        run: ({ after }) =>
          prisma.post.findMany({
            where: { id: { gt: after } },
            orderBy: { id: "asc" },
            take: 1000,
          }),
      },
      "load-two-levels": {
        // The authors, their posts, and the comments of 500 posts in six queries: its adapter binds 98
        // values at most, since D1 allows 100, and LIMIT and OFFSET take two of them.
        queries: 8,
        roundTrips: 8,
        run: ({ after }) =>
          prisma.author.findMany({
            where: { id: { gt: after } },
            orderBy: { id: "asc" },
            take: 50,
            include: { posts: { include: { comments: true } } },
          }),
      },
      insert: { queries: 1, roundTrips: 1, run: (data) => prisma.author.create({ data }) },
    },
  };
});
