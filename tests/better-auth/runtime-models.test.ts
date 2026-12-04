// The /better-auth entry's runtime Models: the tables and columns they store Better Auth's data in, named by Arbor's conventions, and the keys they make.
import type { BetterAuthOptions } from "better-auth";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { withDatabase } from "@forestfuture/arbor";
import { arborAdapter } from "@forestfuture/arbor/better-auth";
import { openBetterAuthDatabase } from "../support/better-auth.ts";

const database = await openBetterAuthDatabase();
afterAll(() => database.harness.dispose());
const db = database.harness.connect();
const { harness } = database;

/** Better Auth's adapter for `options`, its tables freshly made. */
async function adapterFor(options: BetterAuthOptions = {}) {
  await database.runMigrations(options);
  return arborAdapter({ models: {}, database: db })(options);
}

const jane = {
  name: "Jane",
  email: "jane@example.com",
  emailVerified: false,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe("a runtime Model", () => {
  test("stores a table under Arbor's name for its model key", async () => {
    const adapter = await adapterFor();
    await adapter.create({ model: "user", data: jane });
    await adapter.create({
      model: "verification",
      data: { identifier: "jane", value: "a1", expiresAt: new Date() },
    });

    expect(await harness.exec(`SELECT "email", "email_verified" FROM "users"`)).toEqual([
      { email: "jane@example.com", email_verified: expect.anything() },
    ]);
    expect(await harness.exec(`SELECT "identifier" FROM "verifications"`)).toEqual([
      { identifier: "jane" },
    ]);
  });

  test("stores a renamed table and field under the names Better Auth's options give", async () => {
    const adapter = await adapterFor({
      user: { modelName: "members", fields: { email: "emailAddress" } },
    });
    await adapter.create({ model: "user", data: jane });

    expect(await harness.exec(`SELECT "email_address" FROM "members"`)).toEqual([
      { email_address: "jane@example.com" },
    ]);
    expect(
      await adapter.findOne({ model: "user", where: [{ field: "email", value: jane.email }] }),
    ).toMatchObject({ email: "jane@example.com" });
  });

  test("holds a field named like a record's method in a column of its name", async () => {
    const options = {
      user: { additionalFields: { save: { type: "string", required: false } } },
    } satisfies BetterAuthOptions;
    const adapter = await adapterFor(options);
    await adapter.create({ model: "user", data: { ...jane, save: "drafts" } });

    expect(await harness.exec(`SELECT "save" FROM "users"`)).toEqual([{ save: "drafts" }]);
    expect(
      await adapter.findOne({ model: "user", where: [{ field: "email", value: jane.email }] }),
    ).toMatchObject({ save: "drafts" });
  });

  test("makes each key with the Model's generateId", async () => {
    const adapter = await adapterFor();
    const created = await adapter.create({ model: "user", data: jane });

    expect(created.id).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[\da-f]{4}-[\da-f]{12}$/);
  });
});

describe("arborAdapter without a database", () => {
  test("queries the database withDatabase gives", async () => {
    await database.runMigrations({});
    const adapter = arborAdapter()({});

    await withDatabase(db, () => adapter.create({ model: "user", data: jane }));

    expect(await harness.exec(`SELECT "email" FROM "users"`)).toEqual([
      { email: "jane@example.com" },
    ]);
  });
});

describe("a text match", () => {
  test("refuses null text, as Arbor's conditions do", async () => {
    const adapter = await adapterFor();

    await expect(
      adapter.findMany({
        model: "user",
        where: [{ field: "email", operator: "contains", value: null }],
      }),
    ).rejects.toThrow(TypeError);
  });
});

describe("a string field with no index", () => {
  test("holds text past 255 characters, as an OAuth ID token is", async () => {
    const adapter = await adapterFor();
    const user = await adapter.create({ model: "user", data: jane });
    const idToken = "e".repeat(4000);

    await adapter.create({
      model: "account",
      data: { accountId: "jane", providerId: "github", userId: user.id, idToken, ...stamps() },
    });

    expect(await harness.exec(`SELECT "id_token" FROM "accounts"`)).toEqual([
      { id_token: idToken },
    ]);
  });
});

/** The timestamps Better Auth gives every row it creates. */
function stamps() {
  return { createdAt: new Date(), updatedAt: new Date() };
}
