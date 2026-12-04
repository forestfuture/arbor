// A person's first visit through Better Auth's routes, for the packed /better-auth entry's runtime tests (#751): sign up, sign in, then read the session back from its cookie. It imports nothing, so a Bun app can copy it in.

/** Sends a request to Better Auth's routes, by its path, as a browser on the app's origin does. */
export type Send = (path: string, init: RequestInit) => Promise<Response>;

/** The app's origin, which Better Auth trusts as its `baseURL`. */
export const origin = "http://localhost";

/** What each step answered: its status, and the session's email read back from its cookie. */
export interface Visit {
  signedUp: number;
  signedIn: number;
  sessionEmail: string | null;
}

/** A POST of `body` as JSON, from the app's origin. */
function posting(body: Record<string, string>): RequestInit {
  const headers = { "content-type": "application/json", origin };
  return { method: "POST", headers, body: JSON.stringify(body) };
}

/** Signs Jane up, signs her in, then reads her session with the cookie signing in set. */
export async function signUpSignInRead(send: Send): Promise<Visit> {
  const person = { email: "jane@example.com", password: "a long enough password" };
  const signUp = await send("/api/auth/sign-up/email", posting({ name: "Jane", ...person }));
  const signIn = await send("/api/auth/sign-in/email", posting(person));
  const cookie = signIn.headers
    .getSetCookie()
    .map((set) => set.split(";")[0])
    .join("; ");
  const read = await send("/api/auth/get-session", { headers: { cookie, origin } });
  const session = (await read.json()) as { user?: { email?: string } } | null;
  return {
    signedUp: signUp.status,
    signedIn: signIn.status,
    sessionEmail: session?.user?.email ?? null,
  };
}
