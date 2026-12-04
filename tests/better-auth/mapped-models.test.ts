// The /better-auth entry's mapped Models: the app's own Models serving Better Auth's tables, with their names, scopes, validations and callbacks, and the check each gets on first use.
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { APIError } from "better-auth/api";
import { twoFactor } from "better-auth/plugins";
import { afterAll, describe, expect, test } from "vite-plus/test";
import {
  abort,
  InvalidModel,
  Model,
  RecordInvalid,
  RecordNotSaved,
  RecordNotUnique,
} from "@forestfuture/arbor";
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

/** The app's base class, holding its generated schema, making every key, and noting each Model it creates a record of. */
abstract class ApplicationRecord extends Model {
  static override schema = schema;
  static created: string[] = [];
  static {
    this.afterCreate((record) => {
      ApplicationRecord.created.push((record.constructor as typeof Model).modelName);
    });
  }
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

  test("runs the base class's callbacks", async () => {
    await database.runMigrations({});
    const adapter = arborAdapter({ models: { user: Member }, database: db })({});
    ApplicationRecord.created = [];

    await adapter.create({ model: "verification", data: verification });

    expect(ApplicationRecord.created).toEqual(["Verification"]);
  });

  test("extends Model when the mapped Models are on different bases", async () => {
    await database.runMigrations({});
    const adapter = arborAdapter({ models: { user: Member, session: Session }, database: db })({});

    const created = await adapter.create({ model: "verification", data: verification });

    expect(created.id).not.toMatch(/^app-/);
  });
});

/** A two-factor secret, which keeps the secrets it's saved with in the order they were saved. */
class TwoFactor extends Model.define({
  id: { type: "string", null: false, generateId: true },
  secret: "string",
  backupCodes: "string",
  userId: "string",
  verified: "boolean",
  failedVerificationCount: "integer",
  lockedUntil: "datetime",
}) {
  static saved: string[] = [];
  static {
    this.beforeSave((record) => void TwoFactor.saved.push(record.secret ?? ""));
  }
}

describe("the models map", () => {
  test("takes a plugin's key, its table written through the Model mapped to it", async () => {
    const options = { plugins: [twoFactor()] } satisfies BetterAuthOptions;
    await database.runMigrations(options);
    const adapter = arborAdapter({ models: { twoFactor: TwoFactor }, database: db })(options);
    const user = await adapter.create({ model: "user", data: jane });

    await adapter.create({
      model: "twoFactor",
      data: { secret: "s1", backupCodes: "c1", userId: user.id },
    });

    expect(TwoFactor.saved).toEqual(["s1"]);
  });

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

/** Sam's email, as Better Auth's `where` names it. */
const bySam = [{ field: "email", value: sam.email }];

/** The adapter over soft-deletable users, with Jane, and Sam soft-deleted. */
async function withSamSoftDeleted() {
  await database.runMigrations(softDeleting);
  const adapter = arborAdapter({ models: { user: KeptUser }, database: db })(softDeleting);
  await adapter.create({ model: "user", data: jane });
  await adapter.create({ model: "user", data: sam });
  await db.model(KeptUser).where({ email: sam.email }).updateAll({ deletedAt: new Date() });
  return adapter;
}

/** The names in the users table, soft-deleted users' included, in order. */
async function namesInUsers(): Promise<unknown[]> {
  const rows = await database.harness.exec(`SELECT "name" FROM "users" ORDER BY "name"`);
  return rows.map((row) => row.name);
}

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

  test("leaves a row its default scope hides out of every read", async () => {
    const adapter = await withSamSoftDeleted();

    expect(await adapter.findOne({ model: "user", where: bySam })).toBeNull();
    expect(await adapter.findMany({ model: "user" })).toMatchObject([{ email: jane.email }]);
    expect(await adapter.count({ model: "user" })).toBe(1);
  });

  test("leaves a row its default scope hides out of update", async () => {
    const adapter = await withSamSoftDeleted();

    const updated = await adapter.update({ model: "user", where: bySam, update: { name: "S" } });

    expect(updated).toBeNull();
    expect(await namesInUsers()).toEqual(["Jane", "Sam"]);
  });

  test("leaves a row its default scope hides out of updateMany", async () => {
    const adapter = await withSamSoftDeleted();

    const count = await adapter.updateMany({ model: "user", where: [], update: { name: "Kim" } });

    expect(count).toBe(1);
    expect(await namesInUsers()).toEqual(["Kim", "Sam"]);
  });

  test("leaves a row its default scope hides out of deleteMany", async () => {
    const adapter = await withSamSoftDeleted();

    const count = await adapter.deleteMany({ model: "user", where: [] });

    expect(count).toBe(1);
    expect(await namesInUsers()).toEqual(["Sam"]);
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

/** A user whose key is an integer, which can't hold Better Auth's keys. */
class Numbered extends Model.define({
  id: { type: "integer" },
  name: "string",
  email: "string",
  emailVerified: "boolean",
  image: "string",
  createdAt: "datetime",
  updatedAt: "datetime",
}) {
  static override table = "users";
}

/** A user whose key is an attribute other than id. */
class Coded extends Model.define({
  code: { type: "string", null: false, generateId: true },
  name: "string",
  email: "string",
  emailVerified: "boolean",
  image: "string",
  createdAt: "datetime",
  updatedAt: "datetime",
}) {
  static override table = "users";
  static override primaryKey = "code";
}

/** A user whose key is a UUID. */
class Unique extends Model.define({
  id: { type: "uuid", null: false, generateId: true },
  name: "string",
  email: "string",
  emailVerified: "boolean",
  image: "string",
  createdAt: "datetime",
  updatedAt: "datetime",
}) {
  static override table = "users";
}

const uuids = { advanced: { database: { generateId: "uuid" } } } satisfies BetterAuthOptions;
const serial = { advanced: { database: { generateId: "serial" } } } satisfies BetterAuthOptions;

/** How many users the adapter counts through `models`, which checks a mapped user Model first. */
function countUsers(models: Record<string, typeof Model>, options: BetterAuthOptions = {}) {
  return arborAdapter({ models, database: db })(options).count({ model: "user" });
}

describe("the first-use check", () => {
  test("names the table and every field its Model has no attribute of a fitting type for", async () => {
    class Thin extends Model.define({
      id: { type: "string", null: false, generateId: true },
      name: "integer",
      email: "string",
      createdAt: "datetime",
      updatedAt: "json",
    }) {
      static override table = "users";
    }
    await database.runMigrations({});
    const adapter = arborAdapter({ models: { user: Thin }, database: db })({});

    await expect(adapter.count({ model: "user" })).rejects.toThrow(
      new InvalidModel(
        "Thin can't serve Better Auth's user table: name is integer, not string; " +
          "no attribute emailVerified (boolean); no attribute image (string); " +
          "updatedAt is json, not datetime",
      ),
    );
  });

  test("names a key of a type that can't hold Better Auth's keys", async () => {
    await database.runMigrations({});

    await expect(countUsers({ user: Numbered })).rejects.toThrow(
      new InvalidModel(
        "Numbered can't serve Better Auth's user table: its key, id, is integer, not string",
      ),
    );
  });

  test("names a key that isn't the attribute for id", async () => {
    await database.runMigrations({});

    await expect(countUsers({ user: Coded })).rejects.toThrow(
      new InvalidModel("Coded can't serve Better Auth's user table: its key is code, not id"),
    );
  });

  test('takes a uuid key under Better Auth\'s generateId: "uuid"', async () => {
    await database.runMigrations(uuids);

    await expect(countUsers({ user: Unique }, uuids)).resolves.toBe(0);
  });

  test('names a uuid key under Better Auth\'s generateId: "serial"', async () => {
    await database.runMigrations(serial);

    await expect(countUsers({ user: Unique }, serial)).rejects.toThrow(
      new InvalidModel(
        "Unique can't serve Better Auth's user table: its key, id, is uuid, not integer",
      ),
    );
  });
});

/** What the callbacks of the users below saw, in order. */
const seen: string[] = [];

/** A user whose email is normalized, and whose callbacks set its image and note each write. */
class Normalized extends Model.define({
  id: { type: "string", null: false, generateId: true },
  name: "string",
  email: "string",
  emailVerified: "boolean",
  image: "string",
  createdAt: "datetime",
  updatedAt: "datetime",
}) {
  static override table = "users";
  static {
    this.normalizes("email", { with: (email) => email.trim().toLowerCase() });
    this.beforeSave((user) => {
      user.image ??= "avatar.png";
    });
    this.afterCreate((user) => void seen.push(`created ${user.email}`));
    this.beforeDestroy((user) => void seen.push(`destroying ${user.email}`));
  }
}

describe("a mapped Model's record writes", () => {
  test("return the saved record's values, normalized and set by its callbacks", async () => {
    await database.runMigrations({});
    const adapter = arborAdapter({ models: { user: Normalized }, database: db })({});

    const created = await adapter.create({
      model: "user",
      data: { ...jane, email: " Jane@Example.com " },
    });
    const updated = await adapter.update({
      model: "user",
      where: [{ field: "id", value: created.id }],
      update: { email: " JANE@example.org" },
    });

    expect(created).toMatchObject({ email: "jane@example.com", image: "avatar.png" });
    expect(updated).toMatchObject({ email: "jane@example.org", image: "avatar.png" });
  });

  test("run the Model's callbacks on Better Auth's create and delete", async () => {
    await database.runMigrations({});
    seen.length = 0;
    const auth = betterAuthOn({ user: Normalized });
    const adapter = arborAdapter({ models: { user: Normalized }, database: db })({});

    await auth.api.signUpEmail({
      body: { name: "Sam", email: "Sam@Example.com", password: "correct horse" },
    });
    await adapter.delete({ model: "user", where: [{ field: "email", value: sam.email }] });

    expect(seen).toEqual(["created sam@example.com", "destroying sam@example.com"]);
  });
});

/** A user whose name must be three characters or more, and whose callbacks can refuse a save. */
class Strict extends Model.define({
  id: { type: "string", null: false, generateId: true },
  name: "string",
  email: "string",
  emailVerified: "boolean",
  image: "string",
  createdAt: "datetime",
  updatedAt: "datetime",
}) {
  static override table = "users";
  static {
    this.validates("name", { length: { minimum: 3 } });
    this.validates("image", { absence: true });
    this.beforeSave((user) => {
      if (user.name === "Nobody") throw abort("no one by that name");
    });
  }
}

describe("a refused write", () => {
  test("reaches the person signing up as a 422 with the validation's messages", async () => {
    await database.runMigrations({});
    const auth = betterAuthOn({ user: Strict });

    await expect(
      auth.api.signUpEmail({
        body: { name: "Al", email: "al@example.com", password: "correct horse" },
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      body: { code: "VALIDATION_ERROR", message: "Name is too short (minimum is 3 characters)" },
    });
  });

  test("is an APIError holding the RecordInvalid, on create and on update", async () => {
    await database.runMigrations({});
    const adapter = arborAdapter({ models: { user: Strict }, database: db })({});
    const user = await adapter.create({ model: "user", data: jane });

    const refusals = await Promise.all([
      adapter
        .create({ model: "user", data: { ...sam, name: "Al", image: "a.png" } })
        .catch((e) => e),
      adapter
        .update({ model: "user", where: [{ field: "id", value: user.id }], update: { name: "J" } })
        .catch((e) => e),
    ]);

    const fullMessages = [
      "Name is too short (minimum is 3 characters), Image must be blank",
      "Name is too short (minimum is 3 characters)",
    ];
    refusals.forEach((refusal, index) => {
      expect(refusal).toBeInstanceOf(APIError);
      expect(refusal).toMatchObject({
        statusCode: 422,
        body: { code: "VALIDATION_ERROR", message: fullMessages[index] },
      });
      expect(refusal.cause).toBeInstanceOf(RecordInvalid);
    });
  });

  test("from a callback's abort passes on as it is", async () => {
    await database.runMigrations({});
    const adapter = arborAdapter({ models: { user: Strict }, database: db })({});

    await expect(
      adapter.create({ model: "user", data: { ...sam, name: "Nobody" } }),
    ).rejects.toThrow(RecordNotSaved);
  });

  test("from a unique index passes on as it is", async () => {
    await database.runMigrations({});
    const adapter = arborAdapter({ models: { user: Strict }, database: db })({});
    await adapter.create({ model: "user", data: jane });

    await expect(adapter.create({ model: "user", data: jane })).rejects.toThrow(RecordNotUnique);
  });
});

describe("a mapped Model's keys", () => {
  test("are made by its generateId, unless Better Auth's own generateId is set", async () => {
    class Prefixed extends User {
      static override generateId(): string {
        return `user-${crypto.randomUUID()}`;
      }
    }
    await database.runMigrations({});
    const create = (options: BetterAuthOptions, data: typeof jane) =>
      arborAdapter({ models: { user: Prefixed }, database: db })(options).create({
        model: "user",
        data,
      });

    const own = await create({}, jane);
    const betterAuths = await create({ advanced: { database: { generateId: () => "ba-1" } } }, sam);

    expect(own.id).toMatch(/^user-/);
    expect(betterAuths.id).toBe("ba-1");
  });
});
