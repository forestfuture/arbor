// Arbor, as an app on Node uses it: Models on the database `DATABASE_URL` names, from the packed package.
import { lt } from "@forestfuture/arbor";
import type { OpenContender } from "../../harness/contender.ts";
import { Author } from "./src/models/author.ts";
import { Post } from "./src/models/post.ts";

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
  },
  // Its pool is Arbor's own, which never keeps the process running.
  close: async () => {},
});
