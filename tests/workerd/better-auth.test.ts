// The built /better-auth entry in workerd (#751): its packed tarball and Better Auth, imported by name in a Worker that Wrangler bundles as an app's is, run by Miniflare on a real D1 holding the guide's migration. Needs `vp run build` first.
import { readFileSync } from "node:fs";
import type { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { origin, signUpSignInRead, type Send, type Visit } from "../fixtures/better-auth-flow.ts";
import { startMiniflare } from "../support/miniflare.ts";
import { installPacked } from "../support/packed.ts";
import { scratchDirs } from "../support/scratch.ts";
import { bundleWorker, workerCompatibility } from "../support/wrangler.ts";

const fixture = new URL("../fixtures/workerd/better-auth/", import.meta.url).pathname;
const migration = new URL(
  "../../site/snippets/pages/better-auth/migrations/0001_create_better_auth.sql",
  import.meta.url,
);
const scratch = scratchDirs();

/** Sends the flow's requests to the Worker that `mf` runs, on the app's origin. */
function sendingTo(mf: Miniflare): Send {
  return (path, parts) => mf.dispatchFetch(new URL(path, origin), parts);
}

describe("the built /better-auth entry in workerd", () => {
  let mf: Miniflare;
  let visit: Visit;

  beforeAll(async () => {
    mf = startMiniflare({
      main: bundleWorker(
        installPacked(scratch, "better-auth-", ["better-auth"]),
        fixture,
        "better-auth",
      ),
      compatibilityDate: workerCompatibility.date,
      compatibilityFlags: workerCompatibility.flags,
      d1: { DB: "DB" },
    });
    const db = await mf.getD1Database("DB");
    const statements = readFileSync(migration, "utf8").split(/;\s*/).filter(Boolean);
    await db.batch(statements.map((statement) => db.prepare(statement)));
    visit = await signUpSignInRead(sendingTo(mf));
  }, 120_000);
  afterAll(async () => {
    await mf?.dispose();
  });

  test("signs a person up", () => {
    expect(visit.signedUp).toBe(200);
  });

  test("signs a person in once they have signed up", () => {
    expect(visit.signedIn).toBe(200);
  });

  test("reads a signed-in person's session back from its cookie", () => {
    expect(visit.sessionEmail).toBe("jane@example.com");
  });
});
