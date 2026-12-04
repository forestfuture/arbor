// The /better-auth entry's one-to-one joins (#750) on the integer keys Better Auth's `generateId: "serial"` asks for, matched by their values as numbers.
import type { BetterAuthOptions } from "better-auth";
import { afterAll, expect, test } from "vite-plus/test";
import { arborAdapter } from "@forestfuture/arbor/better-auth";
import { openBetterAuthDatabase } from "../support/better-auth.ts";

const database = await openBetterAuthDatabase();
afterAll(() => database.harness.dispose());

const options = {
  advanced: { database: { joins: true, generateId: "serial" } },
} satisfies BetterAuthOptions;

test("a one-to-one join on integer keys attaches each row's joined row", async () => {
  await database.runMigrations(options);
  const adapter = arborAdapter({ models: {}, database: database.db })(options);
  for (const name of ["jane", "sam"]) {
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

  const sessions = await adapter.findMany<{ token: string; user: { name: string } | null }>({
    model: "session",
    sortBy: { field: "token", direction: "asc" },
    join: { user: true },
  });

  expect(sessions.map(({ token, user }) => [token, user?.name ?? null])).toEqual([
    ["jane-token", "jane"],
    ["sam-token", "sam"],
  ]);
});
