// The /better-auth entry with Better Auth's admin and username plugins: the fields they add to users and sessions, stored and read through runtime Models, and the queries their endpoints make.
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { admin, username } from "better-auth/plugins";
import { afterAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { arborAdapter } from "@forestfuture/arbor/better-auth";
import { openBetterAuthDatabase } from "../support/better-auth.ts";

const database = await openBetterAuthDatabase();
afterAll(() => database.harness.dispose());

const options = {
  secret: "a-test-secret-long-enough-for-better-auth",
  baseURL: "http://localhost:3000",
  emailAndPassword: { enabled: true },
  plugins: [admin(), username()],
} satisfies BetterAuthOptions;

const password = "password1234";

/** Better Auth with both plugins, on the adapter. */
function authOn() {
  return betterAuth({ ...options, database: arborAdapter({ models: {}, database: database.db }) });
}

let auth: ReturnType<typeof authOn>;

beforeEach(async () => {
  await database.runMigrations(options);
  auth = authOn();
});

/** The `Cookie` header a browser sends back after a response's `Set-Cookie` lines. */
function cookiesFrom(headers: Headers): Headers {
  const jar = new Map<string, string>();
  for (const line of headers.getSetCookie()) {
    const pair = line.split(";")[0]!;
    const [name, value] = [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)];
    if (value === "") jar.delete(name);
    else jar.set(name, value);
  }
  return new Headers({ cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; ") });
}

/** Signs a user up, with a username when one is given. */
function signUp(name: string, handle?: string) {
  const email = `${name.toLowerCase()}@example.com`;
  return auth.api.signUpEmail({ body: { email, password, name, username: handle } });
}

/** Signs up an admin, and the headers of the admin's session. */
async function signedInAdmin(): Promise<{ id: string; headers: Headers }> {
  const { user } = await signUp("Jane");
  await (await auth.$context).internalAdapter.updateUser(user.id, { role: "admin" });
  const signedIn = await auth.api.signInEmail({
    body: { email: "jane@example.com", password },
    returnHeaders: true,
  });
  return { id: user.id, headers: cookiesFrom(signedIn.headers) };
}

/** A user as Better Auth reads it by ID. */
async function userById(id: string) {
  return (await auth.$context).internalAdapter.findUserById(id);
}

describe("the username plugin", () => {
  test("stores the username in lowercase, with the name as typed for display", async () => {
    const { user } = await signUp("Sam", "Sam_Lee");

    expect(await userById(user.id)).toMatchObject({
      username: "sam_lee",
      displayUsername: "Sam_Lee",
    });
  });

  test("refuses a username another user has", async () => {
    await signUp("Sam", "sam_lee");

    await expect(signUp("Kim", "SAM_LEE")).rejects.toThrow(/username is already taken/i);
  });

  test("answers that a taken username isn't available", async () => {
    await signUp("Sam", "sam_lee");

    expect(await auth.api.isUsernameAvailable({ body: { username: "sam_lee" } })).toEqual({
      available: false,
    });
  });

  test("signs a user in by username in any case", async () => {
    const { user } = await signUp("Sam", "sam_lee");

    const signedIn = await auth.api.signInUsername({ body: { username: "SAM_LEE", password } });

    expect(signedIn?.user.id).toBe(user.id);
  });
});

describe("the admin plugin", () => {
  test("gives a new user the default role, not banned", async () => {
    const { user } = await signUp("Sam");

    expect(await userById(user.id)).toMatchObject({ role: "user", banned: false });
  });

  test("lists the users whose field contains a search, sorted", async () => {
    const { headers } = await signedInAdmin();
    await signUp("Sam");
    await signUp("Kim");

    const listed = await auth.api.listUsers({
      query: {
        searchField: "email",
        searchOperator: "contains",
        searchValue: "m@",
        sortBy: "name",
      },
      headers,
    });

    expect(listed.users.map((user) => user.name)).toEqual(["Kim", "Sam"]);
  });

  test("counts every user a filter matches, past the page it lists", async () => {
    const { headers } = await signedInAdmin();
    await signUp("Sam");
    await signUp("Kim");
    await signUp("Lee");

    const listed = await auth.api.listUsers({
      query: { filterField: "role", filterValue: "user", limit: 2 },
      headers,
    });

    expect({ listed: listed.users.length, total: listed.total }).toEqual({ listed: 2, total: 3 });
  });

  test("stores a user's new role", async () => {
    const { headers } = await signedInAdmin();
    const { user } = await signUp("Sam");

    await auth.api.setRole({ body: { userId: user.id, role: "admin" }, headers });

    expect(await userById(user.id)).toMatchObject({ role: "admin" });
  });

  test("stores a ban with its reason and when it ends", async () => {
    const { headers } = await signedInAdmin();
    const { user } = await signUp("Sam");

    await auth.api.banUser({
      body: { userId: user.id, banReason: "spam", banExpiresIn: 3600 },
      headers,
    });

    expect(await userById(user.id)).toMatchObject({
      banned: true,
      banReason: "spam",
      banExpires: expect.any(Date),
    });
  });

  test("refuses to sign a banned user in", async () => {
    const { headers } = await signedInAdmin();
    const { user } = await signUp("Sam");
    await auth.api.banUser({ body: { userId: user.id }, headers });

    await expect(
      auth.api.signInEmail({ body: { email: "sam@example.com", password } }),
    ).rejects.toThrow(/banned/i);
  });

  test("records who started an impersonated session", async () => {
    const { id, headers } = await signedInAdmin();
    const { user } = await signUp("Sam");

    const started = await auth.api.impersonateUser({
      body: { userId: user.id },
      headers,
      returnHeaders: true,
    });

    const current = await auth.api.getSession({ headers: cookiesFrom(started.headers) });
    expect(current?.session).toMatchObject({ userId: user.id, impersonatedBy: id });
  });
});
