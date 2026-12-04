// A Worker on the built /better-auth entry, imported by its name as an app's is, for tests/workerd/better-auth.test.ts: Better Auth defined at module scope with no `database`, answering its routes inside withDatabase on the request's D1, as the guide's Worker does.
import { withDatabase } from "@forestfuture/arbor";
import { arborAdapter } from "@forestfuture/arbor/better-auth";
import { connect } from "@forestfuture/arbor/d1";
import { betterAuth } from "better-auth";

interface Env {
  DB: Parameters<typeof connect>[0];
}

const auth = betterAuth({
  database: arborAdapter(),
  emailAndPassword: { enabled: true },
  secret: "a test secret, long enough for Better Auth",
  baseURL: "http://localhost",
});

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return withDatabase(connect(env.DB), () => auth.handler(request));
  },
};
