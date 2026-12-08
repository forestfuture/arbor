import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { Comment } from "../fixtures/models/comment.ts";
import type { QueryEvent } from "../../packages/arbor/src/executor.ts";
import { openHarness, type Harness } from "../support/harness.ts";

// whereMissing and whereAssociated (#439): records by whether an association links them to one.

describe("whereMissing", () => {
  let harness: Harness;
  const queries: QueryEvent[] = [];
  const db = () => harness.connect({ onQuery: (event) => queries.push(event) });

  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeEach(async () => {
    queries.length = 0;
    await harness.reset("comments", "posts", "profiles", "users");
    await harness.exec(
      "INSERT INTO users (id, email, role) VALUES (1, 'a@example.com', 'admin'), (2, 'b@example.com', 'guest'), (3, 'c@example.com', 'admin')",
    );
    await harness.exec(
      "INSERT INTO posts (id, user_id, title) VALUES (10, 1, 'A1'), (11, 1, 'A2'), (12, 2, 'B1')",
    );
    await harness.exec(
      "INSERT INTO comments (id, post_id, body) VALUES (100, 10, 'on A1'), (101, 12, 'on B1'), (102, NULL, 'loose')",
    );
  });

  test("a belongsTo finds the records with no linked record, in one query", async () => {
    const comments = await db().model(Comment).whereMissing("post").toArray();

    expect(comments.map((comment) => comment.body)).toEqual(["loose"]);
    expect(queries).toHaveLength(1);
  });
});
