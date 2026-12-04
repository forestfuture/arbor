// src/auth.ts: Better Auth, storing its users, sessions and accounts through Arbor.
import { betterAuth } from "better-auth";
import { arborAdapter } from "@forestfuture/arbor/better-auth";

export const auth = betterAuth({
  database: arborAdapter(),
  emailAndPassword: { enabled: true },
});
