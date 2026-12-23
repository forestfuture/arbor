// Prisma ORM 7 on its `pg` driver adapter, with its defaults: an association is loaded with a query of its own.
//
// Written from https://www.prisma.io/docs/orm/v7/prisma-client/queries/crud, and from
// filtering-and-sorting, pagination and relation-queries beside it.
import { PrismaPg } from "@prisma/adapter-pg";
import type { OpenContender } from "../../harness/contender.ts";
import { PrismaClient } from "./generated/prisma/client.ts";

export const open: OpenContender = (url) => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  return {
    operations: {
      "find-by-key": { queries: 1, run: ({ id }) => prisma.author.findUnique({ where: { id } }) },
      "filtered-page": {
        queries: 1,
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
        run: ({ after }) =>
          prisma.post.findMany({
            where: { id: { gt: after } },
            orderBy: { id: "asc" },
            take: 1000,
          }),
      },
      "load-two-levels": {
        queries: 3,
        run: ({ after }) =>
          prisma.author.findMany({
            where: { id: { gt: after } },
            orderBy: { id: "asc" },
            take: 50,
            include: { posts: { include: { comments: true } } },
          }),
      },
      insert: { queries: 1, run: (data) => prisma.author.create({ data }) },
    },
    close: () => prisma.$disconnect(),
  };
};
