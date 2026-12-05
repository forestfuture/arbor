import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { connect, type QueryEvent } from "../../../packages/arbor/src/adapters/d1/index.ts";
import { Post } from "../../fixtures/models/post.ts";
import { User } from "../../fixtures/models/user.ts";
import { createTestDatabase, recordingRoundTrips, type TestDatabase } from "../../support/d1.ts";

let binding: TestDatabase;
let dispose: () => Promise<void>;
const events: QueryEvent[] = [];
let roundTrips: string[];
let recorded: TestDatabase;

beforeAll(async () => {
  ({ db: binding, dispose } = await createTestDatabase());
  await binding.batch([
    binding.prepare("INSERT INTO users (id, email) VALUES (1, 'jane@example.com')"),
    binding.prepare("INSERT INTO users (id, email) VALUES (2, 'sam@example.com')"),
    binding.prepare(
      "INSERT INTO posts (id, user_id, title) VALUES (1, 1, 'Hello'), (2, 1, 'Again')",
    ),
  ]);
});
afterAll(() => dispose());
beforeEach(() => {
  events.length = 0;
  ({ binding: recorded, roundTrips } = recordingRoundTrips(binding));
});

const db = () => connect(recorded, { onQuery: (event) => events.push(event) });

describe("reads started together go to D1 as one batch (#219)", () => {
  test("three reads in Promise.all are one round trip, each with its own rows", async () => {
    const database = db();

    const [jane, posts, users] = await Promise.all([
      database.model(User).find(1),
      database.model(Post).where({ userId: 1 }).order({ id: "asc" }).toArray(),
      database.model(User).count(),
    ]);

    expect(jane.email).toBe("jane@example.com");
    expect(posts.map((post) => post.title)).toEqual(["Hello", "Again"]);
    expect(users).toBe(2);
    expect(roundTrips).toEqual(["batch of 3"]);
    expect(events).toHaveLength(3);
  });
});
