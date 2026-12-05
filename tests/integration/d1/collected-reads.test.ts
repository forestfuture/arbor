import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { InvalidModel, Model, withDatabase } from "../../../packages/arbor/src/index.ts";
import {
  connect,
  withSession,
  type QueryEvent,
} from "../../../packages/arbor/src/adapters/d1/index.ts";
import { Post } from "../../fixtures/models/post.ts";
import { Profile } from "../../fixtures/models/profile.ts";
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

// Its table, inferred as "ghosts", doesn't exist.
class Ghost extends Model.define({ id: { type: "integer", null: false } }) {}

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

  test("three Model statics in Promise.all inside withDatabase are one round trip", async () => {
    const [jane, posts, users] = await withDatabase(db(), () =>
      Promise.all([User.find(1), Post.where({ userId: 1 }).count(), User.count()]),
    );

    expect(jane.email).toBe("jane@example.com");
    expect([posts, users]).toEqual([2, 2]);
    expect(roundTrips).toEqual(["batch of 3"]);
  });

  test("a read on its own is sent alone", async () => {
    expect(await db().model(User).count()).toBe(2);

    expect(roundTrips).toEqual(["alone"]);
  });

  test("reads awaited one after another are each sent alone", async () => {
    const database = db();

    const jane = await database.model(User).find(1);
    const posts = await database.model(Post).where({ userId: jane.id }).count();

    expect(posts).toBe(2);
    expect(roundTrips).toEqual(["alone", "alone"]);
  });

  test("one failing read among three: the others succeed, and it gets its own error", async () => {
    const database = db();

    const [jane, ghosts, users] = await Promise.allSettled([
      database.model(User).find(1),
      database.model(Ghost).count(),
      database.model(User).count(),
    ]);

    expect(jane).toMatchObject({ status: "fulfilled", value: { email: "jane@example.com" } });
    expect(users).toEqual({ status: "fulfilled", value: 2 });
    expect(ghosts).toMatchObject({ status: "rejected", reason: expect.any(InvalidModel) });
    expect((ghosts as PromiseRejectedResult).reason.message).toMatch(
      /Ghost's table "ghosts" doesn't exist/,
    );
    expect(roundTrips).toEqual(["batch of 3", "alone", "alone", "alone"]);
  });

  test("when the batch fails, onQuery hears each read once, as if sent alone", async () => {
    const database = db();

    await Promise.allSettled([database.model(User).count(), database.model(Ghost).count()]);

    // Sent again at once, each on its own, so either may be heard first.
    const heard = events.map(
      ({ model, error }) => `${model} ${error === undefined ? "read" : "failed"}`,
    );
    expect(heard.toSorted()).toEqual(["Ghost failed", "User read"]);
  });
});

describe("batches that join the collected batch (#219)", () => {
  test("a preload's batch joins reads started with it", async () => {
    const database = db();

    const [users, posts] = await Promise.all([
      database.model(User).includes("posts").order({ id: "asc" }).toArray(),
      database.model(Post).count(),
    ]);

    expect(users.map((user) => user.loaded("posts").length)).toEqual([2, 0]);
    expect(posts).toBe(2);
    expect(roundTrips).toEqual(["batch of 3"]);
  });

  test("a page's batch joins reads started with it", async () => {
    const database = db();

    const [page, jane] = await Promise.all([
      database.model(Post).order({ id: "asc" }).paginate({ page: 1, perPage: 1 }),
      database.model(User).find(1),
    ]);

    expect(page).toMatchObject({ total: 2, records: [{ title: "Hello" }] });
    expect(jane.email).toBe("jane@example.com");
    expect(roundTrips).toEqual(["batch of 3"]);
  });
});

describe("a write started beside collected reads (#219)", () => {
  test("goes alone, after the reads started before it", async () => {
    const database = db();

    const [users, posts, updated] = await Promise.all([
      database.model(User).count(),
      database.model(Post).count(),
      database.model(Profile).where({ userId: 1 }).updateAll({ bio: "Hi" }),
    ]);

    expect([users, posts, updated]).toEqual([2, 2, 0]);
    expect(roundTrips).toEqual(["batch of 2", "alone"]);
  });
});

describe("where reads are collected (#219)", () => {
  test("reads on two Databases in one Promise.all make one batch each", async () => {
    const [one, two] = [db(), db()];

    const counts = await Promise.all([
      one.model(User).count(),
      two.model(User).count(),
      one.model(Post).count(),
      two.model(Post).count(),
    ]);

    expect(counts).toEqual([2, 2, 2, 2]);
    expect(roundTrips).toEqual(["batch of 2", "batch of 2"]);
  });

  test("a Database with a Session batches its reads through the Session", async () => {
    const database = connect(recorded, { session: "first-primary" });

    const counts = await Promise.all([database.model(User).count(), database.model(Post).count()]);

    expect(counts).toEqual([2, 2]);
    expect(roundTrips).toEqual(["session batch of 2"]);
  });

  test("two withDatabase calls sharing a Database never share a batch", async () => {
    const database = db();
    const request = () => withDatabase(database, () => Promise.all([User.count(), Post.count()]));

    expect(await Promise.all([request(), request()])).toEqual([
      [2, 2],
      [2, 2],
    ]);
    expect(roundTrips).toEqual(["batch of 2", "batch of 2"]);
  });
});

describe("batchReads: false (#219)", () => {
  test("sends reads started together one by one", async () => {
    const database = connect(recorded, { batchReads: false });

    const counts = await Promise.all([database.model(User).count(), database.model(Post).count()]);

    expect(counts).toEqual([2, 2]);
    expect(roundTrips).toEqual(["alone", "alone"]);
  });

  test("withSession given batchReads: false sends a Session's reads one by one", async () => {
    const request = new Request("https://example.com/");

    await withSession(request, recorded, { batchReads: false }, async () => {
      await Promise.all([User.count(), Post.count()]);
      return new Response();
    });

    expect(roundTrips).toEqual(["session alone", "session alone"]);
  });
});

describe("collected reads and the request cache (#219)", () => {
  test("an identical read started with it is answered from the cache, not sent twice", async () => {
    const counts = await withDatabase(db(), () =>
      Promise.all([User.count(), User.count(), Post.count()]),
    );

    expect(counts).toEqual([2, 2, 2]);
    expect(roundTrips).toEqual(["batch of 2"]);
    expect(events.map((event) => event.cached === true)).toEqual([false, false, true]);
  });
});
