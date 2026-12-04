// The /better-auth entry's mapped Models: the app's own Models serving Better Auth's tables, with their names, scopes, validations and callbacks, and the check each gets on first use.
import { afterAll, describe, expect, test } from "vite-plus/test";
import { Model } from "@forestfuture/arbor";
import { arborAdapter } from "@forestfuture/arbor/better-auth";
import { d1 } from "@forestfuture/arbor/d1";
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

/** A session, with an attribute for each of Better Auth's fields. */
class Session extends Model.define({
  id: { type: "string", null: false, generateId: true },
  expiresAt: "datetime",
  token: "string",
  createdAt: "datetime",
  updatedAt: "datetime",
  ipAddress: "string",
  userAgent: "string",
  userId: "string",
}) {}

/** The attributes of Better Auth's user table, as `arbor schema` generates them. */
const users = {
  id: { type: "string", null: false, generateId: true },
  name: { type: "string", null: false },
  email: { type: "string", null: false },
  emailVerified: { type: "boolean", null: false },
  image: "string",
  createdAt: { type: "datetime", null: false },
  updatedAt: { type: "datetime", null: false },
} as const;

const schema = {
  adapter: d1({ binding: "DB" }),
  tables: { users: { attributes: users, primaryKey: "id" } },
} as const;

/** The app's base class, holding its generated schema, and making every key. */
abstract class ApplicationRecord extends Model {
  static override schema = schema;
  static override generateId(): string {
    return `app-${crypto.randomUUID()}`;
  }
}

/** A user, generated from the schema its base class holds. */
class Member extends ApplicationRecord {
  static override table = "users";
}

/** A verification Better Auth asks for, which has no Model of the app's. */
const verification = { identifier: "jane", value: "a1", expiresAt: new Date() };

describe("a runtime Model beside mapped ones", () => {
  test("extends the base class holding the mapped Models' schema", async () => {
    await database.runMigrations({});
    const adapter = arborAdapter({ models: { user: Member }, database: db })({});

    const created = await adapter.create({ model: "verification", data: verification });

    expect(created.id).toMatch(/^app-/);
  });

  test("extends Model when the mapped Models are on different bases", async () => {
    await database.runMigrations({});
    const adapter = arborAdapter({ models: { user: Member, session: Session }, database: db })({});

    const created = await adapter.create({ model: "verification", data: verification });

    expect(created.id).not.toMatch(/^app-/);
  });
});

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
