// Arbor, as an app on Node uses it: Models on the database `DATABASE_URL` names, from the packed package.
import { gt, lt } from "@forestfuture/arbor";
import type { OpenContender } from "../../harness/contender.ts";
import { Author } from "./src/models/author.ts";
import { Post } from "./src/models/post.ts";
import { ValidatedAuthor } from "./src/models/validated-author.ts";

export const open: OpenContender = () => ({
  operations: {
    "find-by-key": { queries: 1, run: ({ id }) => Author.find(id) },
    "filtered-page": {
      queries: 1,
      run: ({ before }) =>
        Post.where({ published: true, createdAt: lt(before) })
          .order({ createdAt: "desc" })
          .limit(10)
          .offset(10)
          .toArray(),
    },
    "load-1000": {
      queries: 1,
      run: ({ after }) =>
        Post.where({ id: gt(after) })
          .order({ id: "asc" })
          .limit(1000)
          .toArray(),
    },
    "load-two-levels": {
      queries: 3,
      run: ({ after }) =>
        Author.where({ id: gt(after) })
          .order({ id: "asc" })
          .limit(50)
          .includes({ posts: "comments" })
          .toArray(),
      plain: (authors: Author[]) =>
        authors.map((author) => author.toJSON({ include: { posts: { include: "comments" } } })),
    },
    insert: {
      queries: 1,
      async run(input) {
        const { rows } = await Author.insert(input, {
          returning: ["id", "name", "email", "createdAt"],
        });
        return rows[0];
      },
    },
    create: { queries: 1, run: (input) => ValidatedAuthor.create(input) },
  },
  // Its pool is Arbor's own, which never keeps the process running.
  close: async () => {},
});
