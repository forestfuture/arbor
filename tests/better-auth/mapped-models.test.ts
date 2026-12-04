// The /better-auth entry's mapped Models: the app's own Models serving Better Auth's tables, with their names, scopes, validations and callbacks, and the check each gets on first use.
import { afterAll, describe, expect, test } from "vite-plus/test";
import { Model } from "@forestfuture/arbor";
import { arborAdapter } from "@forestfuture/arbor/better-auth";
import { openBetterAuthDatabase } from "../support/better-auth.ts";

const database = await openBetterAuthDatabase();
afterAll(() => database.harness.dispose());
const { db } = database;

/** A user, with an attribute for each of Better Auth's fields. */
class User extends Model.define({
  id: { type: "string", null: false, generateId: true },
  name: "string",
  email: "string",
  emailVerified: "boolean",
  image: "string",
  createdAt: "datetime",
  updatedAt: "datetime",
}) {}

describe("the models map", () => {
  test("refuses a key Better Auth has no table for, listing the keys it has", async () => {
    await database.runMigrations({});
    const adapter = arborAdapter({ models: { users: User }, database: db });

    expect(() => adapter({})).toThrow(
      new TypeError(
        "arborAdapter's models: Better Auth has no model key users. Its keys are user, session, account, verification.",
      ),
    );
  });
});
