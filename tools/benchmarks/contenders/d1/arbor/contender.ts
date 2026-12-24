// Arbor, as an app on Workers uses it: Models on the Worker's `DB` binding, from the packed package.
//
// Written from the guide's pages on querying, preloading and persistence, in site/docs.
import { gt, lt } from "@forestfuture/arbor";
import { serve } from "../../../harness/d1/serve.ts";
import { Author } from "./src/models/author.ts";
import { Post } from "./src/models/post.ts";
import { ValidatedAuthor } from "./src/models/validated-author.ts";

// Compared by their attributes(), which keep a Date a Date: toJSON() makes it text.
const attributes = (record: Author | Post | ValidatedAuthor) => record.attributes();
const allAttributes = (records: Post[]) => records.map(attributes);

async function withPosts(author: Author) {
  const posts = await author.posts().toArray(); // loaded already, as each post's comments are
  return { ...author.attributes(), posts: await Promise.all(posts.map(withComments)) };
}

async function withComments(post: Post) {
  const comments = await post.comments().toArray();
  return { ...post.attributes(), comments: comments.map((comment) => comment.attributes()) };
}

export default serve(() => ({
  operations: {
    "find-by-key": {
      queries: 1,
      roundTrips: 1,
      run: ({ id }) => Author.find(id),
      plain: attributes,
    },
    "filtered-page": {
      queries: 1,
      roundTrips: 1,
      run: ({ before }) =>
        Post.where({ published: true, createdAt: lt(before) })
          .order({ createdAt: "desc" })
          .limit(10)
          .offset(10)
          .toArray(),
      plain: allAttributes,
    },
    "load-1000": {
      queries: 1,
      roundTrips: 1,
      run: ({ after }) =>
        Post.where({ id: gt(after) })
          .order({ id: "asc" })
          .limit(1000)
          .toArray(),
      plain: allAttributes,
    },
    "load-two-levels": {
      queries: 3,
      roundTrips: 1,
      run: ({ after }) =>
        Author.where({ id: gt(after) })
          .order({ id: "asc" })
          .limit(50)
          .includes({ posts: "comments" })
          .toArray(),
      plain: (authors: Author[]) => Promise.all(authors.map(withPosts)),
    },
    // create() and not insert(), which is for many rows: its SQL is slower for one.
    insert: { queries: 1, roundTrips: 1, run: (input) => Author.create(input), plain: attributes },
    create: {
      queries: 1,
      roundTrips: 1,
      run: (input) => ValidatedAuthor.create(input),
      plain: attributes,
    },
  },
}));
