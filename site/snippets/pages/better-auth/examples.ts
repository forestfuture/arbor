import { withDatabase } from "@forestfuture/arbor";
import { arborAdapter } from "@forestfuture/arbor/better-auth";
import { connect } from "@forestfuture/arbor/d1";
import { betterAuth } from "better-auth";
import { auth } from "./src/auth";
import { User } from "./src/models/user";

// #region worker
// src/worker.ts: Better Auth answers its own routes, its queries going through the request's database.
export const worker = {
  fetch(request, env) {
    return withDatabase(connect(env.DB), () => auth.handler(request));
  },
} satisfies ExportedHandler<Env>;
// #endregion worker

// #region database
// src/worker.ts: every query through one database, with no withDatabase around it.
export const direct = {
  fetch(request, env) {
    const perRequest = betterAuth({
      database: arborAdapter({ database: connect(env.DB) }),
      emailAndPassword: { enabled: true },
    });
    return perRequest.handler(request);
  },
} satisfies ExportedHandler<Env>;
// #endregion database

// #region renamed
// src/auth.ts: the users in a table named members, and their email in email_address.
export const renamed = betterAuth({
  database: arborAdapter(),
  user: { modelName: "members", fields: { email: "emailAddress" } },
});
// #endregion renamed

// #region models
// src/auth.ts: Better Auth's users through your User Model, and its other tables through Models the adapter builds.
export const mapped = betterAuth({
  database: arborAdapter({ models: { user: User } }),
  emailAndPassword: { enabled: true },
});
// #endregion models
