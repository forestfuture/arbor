import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { Post } from "../fixtures/models/post.ts";
import type { QueryEvent } from "../../packages/arbor/src/executor.ts";
import { openHarness, type Harness } from "../support/harness.ts";

// Reading a joined Model's attributes (#441): `pluck` and `pick` of `"user.email"`.

describe("plucking joined attributes", () => {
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
      "INSERT INTO users (id, email, role, is_active, created_at) VALUES (1, 'a@example.com', 'admin', ?, '2026-01-02T03:04:05.000Z'), (2, 'b@example.com', NULL, ?, NULL)",
      [true, false],
    );
    await harness.exec(
      "INSERT INTO posts (id, user_id, title) VALUES (10, 1, 'A1'), (11, 1, 'A2'), (12, 2, 'B1')",
    );
  });

  test("a joined attribute is read as its Model's attribute, in one query", async () => {
    const posts = db().model(Post).joins("user").order({ id: "asc" });

    expect(await posts.pluck("user.email")).toEqual([
      "a@example.com",
      "a@example.com",
      "b@example.com",
    ]);
    expect(await posts.pluck("user.isActive")).toEqual([true, true, false]);
    expect(await posts.pluck("user.createdAt")).toEqual([
      new Date("2026-01-02T03:04:05.000Z"),
      new Date("2026-01-02T03:04:05.000Z"),
      null,
    ]);
    expect(queries).toHaveLength(3);
  });
});
