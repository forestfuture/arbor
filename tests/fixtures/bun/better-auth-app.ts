// An app on the built /better-auth entry under Bun, for tests/bun/better-auth.test.ts: Better Auth defined at module scope with no `database`, answering its routes inside withDatabase on a SQLite file through the /sqlite entry, the file holding the migration MIGRATION names. It prints what each step answered as JSON.
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { withDatabase } from "@forestfuture/arbor";
import { arborAdapter } from "@forestfuture/arbor/better-auth";
import { connect } from "@forestfuture/arbor/sqlite";
import { betterAuth } from "better-auth";
import { origin, signUpSignInRead } from "../better-auth-flow.ts";

const auth = betterAuth({
  database: arborAdapter(),
  emailAndPassword: { enabled: true },
  secret: "a test secret, long enough for Better Auth",
  baseURL: origin,
});

/** A person's first visit, each request answered inside withDatabase on the app's SQLite file. */
async function visit() {
  const file = process.env["DATABASE_URL"]!;
  new DatabaseSync(file).exec(readFileSync(process.env["MIGRATION"]!, "utf8"));
  const db = connect(file);
  const answered = await signUpSignInRead((path, parts) =>
    withDatabase(db, () => auth.handler(new Request(new URL(path, origin), parts))),
  );
  return { bun: process.versions["bun"], ...answered };
}

try {
  console.log(JSON.stringify(await visit()));
} catch (error) {
  console.log(JSON.stringify({ error: String(error) }));
}
