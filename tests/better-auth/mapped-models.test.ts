// The /better-auth entry's mapped Models: the app's own Models serving Better Auth's tables, with their names, scopes, validations and callbacks, and the check each gets on first use.
import { betterAuth, type BetterAuthOptions } from "better-auth";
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

/** A user whose email Better Auth's `fields` renames, kept in the column Arbor's own users use. */
class Person extends Model.define({
  id: { type: "string", null: false, generateId: true },
  name: "string",
  emailAddress: { type: "string", column: "email" },
  emailVerified: "boolean",
  image: "string",
  createdAt: "datetime",
  updatedAt: "datetime",
}) {
  static override table = "users";
}

/** Better Auth's user table with a column for soft-deleting, which Better Auth never writes. */
const softDeleting = {
  user: { additionalFields: { deletedAt: { type: "date", required: false, input: false } } },
} satisfies BetterAuthOptions;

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

const jane = {
  name: "Jane",
  email: "jane@example.com",
  emailVerified: false,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const sam = { ...jane, name: "Sam", email: "sam@example.com" };

describe("a mapped Model", () => {
  test("stores Better Auth's data in its own table and columns, a rename naming its attribute", async () => {
    await database.runMigrations({});
    const options = { user: { modelName: "members", fields: { email: "emailAddress" } } };
    const adapter = arborAdapter({ models: { user: Person }, database: db })(options);

    await adapter.create({ model: "user", data: jane });

    expect(await database.harness.exec(`SELECT "email" FROM "users"`)).toEqual([
      { email: "jane@example.com" },
    ]);
    expect(
      await adapter.findOne({ model: "user", where: [{ field: "email", value: jane.email }] }),
    ).toMatchObject({ email: "jane@example.com" });
  });

  test("applies its default scope to every read and bulk write", async () => {
    await database.runMigrations(softDeleting);
    const adapter = arborAdapter({ models: { user: KeptUser }, database: db })(softDeleting);
    await adapter.create({ model: "user", data: jane });
    await adapter.create({ model: "user", data: sam });
    await db.model(KeptUser).where({ email: sam.email }).updateAll({ deletedAt: new Date() });
    const bySam = [{ field: "email", value: sam.email }];

    expect(await adapter.findOne({ model: "user", where: bySam })).toBeNull();
    expect(await adapter.findMany({ model: "user" })).toMatchObject([{ email: jane.email }]);
    expect(await adapter.count({ model: "user" })).toBe(1);
    expect(await adapter.update({ model: "user", where: bySam, update: { name: "S" } })).toBeNull();
    expect(await adapter.updateMany({ model: "user", where: [], update: { name: "J" } })).toBe(1);
    expect(await adapter.deleteMany({ model: "user", where: [] })).toBe(1);
    expect(await database.harness.exec(`SELECT "name" FROM "users"`)).toEqual([{ name: "Sam" }]);
  });

  test("keeps a user its default scope leaves out from signing in", async () => {
    await database.runMigrations(softDeleting);
    const auth = betterAuthOn({ user: KeptUser }, softDeleting);
    for (const { name, email } of [jane, sam]) {
      await auth.api.signUpEmail({ body: { name, email, password: "correct horse" } });
    }
    await db.model(KeptUser).where({ email: sam.email }).updateAll({ deletedAt: new Date() });
    const signIn = (email: string) =>
      auth.api.signInEmail({ body: { email, password: "correct horse" } });

    await expect(signIn(jane.email)).resolves.toMatchObject({ user: { email: jane.email } });
    await expect(signIn(sam.email)).rejects.toMatchObject({ statusCode: 401 });
  });
});

/** Better Auth on the test's database, with email and password sign-in, through `models`. */
function betterAuthOn(models: Record<string, typeof Model>, options: BetterAuthOptions = {}) {
  return betterAuth({
    ...options,
    database: arborAdapter({ models, database: db }),
    emailAndPassword: { enabled: true },
    secret: "a test secret that is long enough to use",
    baseURL: "http://localhost:3000",
    logger: { disabled: true },
  });
}
