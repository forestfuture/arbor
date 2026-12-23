// Arbor, as an app on Node uses it: Models on the database `DATABASE_URL` names, from the packed package.
import type { OpenContender } from "../../harness/contender.ts";
import { Author } from "./src/models/author.ts";

export const open: OpenContender = () => ({
  operations: {
    "find-by-key": { queries: 1, run: ({ id }) => Author.find(id) },
  },
  // Its pool is Arbor's own, which never keeps the process running.
  close: async () => {},
});
