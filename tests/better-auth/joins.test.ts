// The /better-auth entry's joins (#750), with Better Auth's `advanced.database.joins` on: a one-to-one join served with one query per joined table, a one-to-many join left to Better Auth's own queries, and the joined Model's default scope.
import type { BetterAuthOptions } from "better-auth";
import { afterAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { Model } from "@forestfuture/arbor";
import { arborAdapter } from "@forestfuture/arbor/better-auth";
import { openBetterAuthDatabase } from "../support/better-auth.ts";

const database = await openBetterAuthDatabase();
afterAll(() => database.harness.dispose());

/** Joins on, and a user column for soft-deleting, which Better Auth never writes. */
const options = {
  advanced: { database: { joins: true } },
  user: { additionalFields: { deletedAt: { type: "date", required: false, input: false } } },
} satisfies BetterAuthOptions;

await database.runMigrations(options);

/** The SQL of each query the adapter sends, in order. */
const sent: string[] = [];
const db = database.harness.connect({ onQuery: (event) => void sent.push(event.sql) });

/** A user that is soft-deleted, its default scope leaving it out once it is. */
class KeptUser extends Model.define({
  id: { type: "string", null: false, generateId: true },
  name: "string",
  email: "string",
  emailVerified: "boolean",
  image: "string",
  createdAt: "datetime",
  updatedAt: "datetime",
  deletedAt: "datetime",
}) {
  static override table = "users";
  static {
    this.defaultScope((q) => q.where({ deletedAt: null }));
  }
}

const adapter = arborAdapter({ models: { user: KeptUser }, database: db })(options);

beforeEach(() => database.harness.reset("sessions", "accounts", "users"));

/** Users with these names, each with one session, which `sent` then starts empty after. */
async function usersWithSessions(...names: string[]): Promise<void> {
  for (const name of names) {
    const now = new Date();
    const user = await adapter.create<{ id: string }>({
      model: "user",
      data: {
        name,
        email: `${name}@example.com`,
        emailVerified: false,
        createdAt: now,
        updatedAt: now,
      },
    });
    await adapter.create({
      model: "session",
      data: {
        userId: user.id,
        token: `${name}-token`,
        expiresAt: now,
        createdAt: now,
        updatedAt: now,
      },
    });
  }
  sent.length = 0;
}

describe("a one-to-one join", () => {
  test("on a list is two queries, each row with its joined row", async () => {
    await usersWithSessions("jane", "sam", "kim");

    const sessions = await adapter.findMany<{ token: string; user: { name: string } }>({
      model: "session",
      sortBy: { field: "token", direction: "asc" },
      join: { user: true },
    });

    expect(sent).toHaveLength(2);
    expect(sessions.map(({ token, user }) => [token, user.name])).toEqual([
      ["jane-token", "jane"],
      ["kim-token", "kim"],
      ["sam-token", "sam"],
    ]);
  });
});

describe("a joined Model's default scope", () => {
  test("joins a row it hides as null", async () => {
    await usersWithSessions("jane", "sam");
    await db.model(KeptUser).where({ name: "sam" }).updateAll({ deletedAt: new Date() });

    const sessions = await adapter.findMany<{ token: string; user: { name: string } | null }>({
      model: "session",
      sortBy: { field: "token", direction: "asc" },
      join: { user: true },
    });

    expect(sessions.map(({ token, user }) => [token, user?.name ?? null])).toEqual([
      ["jane-token", "jane"],
      ["sam-token", null],
    ]);
  });
});

/** A user whose key is normalized to lower case, a normalization declared after users were saved. */
class LowercasedUser extends Model.define({
  id: { type: "string", null: false, generateId: true },
  name: "string",
  email: "string",
  emailVerified: "boolean",
  image: "string",
  createdAt: "datetime",
  updatedAt: "datetime",
  deletedAt: "datetime",
}) {
  static override table = "users";
  static {
    this.normalizes("id", { with: (id) => id.toLowerCase() });
  }
}

describe("a joined row's key", () => {
  test("is looked up as the base row holds it, not normalized again", async () => {
    const lowercased = arborAdapter({ models: { user: LowercasedUser }, database: db })(options);
    const now = new Date();
    await db.model(KeptUser).create({
      id: "Jane-1",
      name: "jane",
      email: "jane@example.com",
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
    });
    await lowercased.create({
      model: "session",
      data: {
        userId: "Jane-1",
        token: "jane-token",
        expiresAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    const sessions = await lowercased.findMany<{ user: { name: string } | null }>({
      model: "session",
      join: { user: true },
    });

    expect(sessions.map(({ user }) => user?.name ?? null)).toEqual(["jane"]);
  });
});

describe("a one-to-many join", () => {
  test("on a list is left to Better Auth: one query, then one for each row", async () => {
    await usersWithSessions("jane", "sam", "kim");

    const users = await adapter.findMany<{ session: unknown[] }>({
      model: "user",
      join: { session: true },
    });

    expect(sent).toHaveLength(1 + 3);
    expect(users.map((user) => user.session)).toEqual([
      [expect.anything()],
      [expect.anything()],
      [expect.anything()],
    ]);
  });
});
