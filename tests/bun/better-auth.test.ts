// The built /better-auth entry under Bun (#751): its packed tarball and Better Auth, imported by name in an app that Bun runs on a SQLite file holding the guide's migration, through /sqlite's node:sqlite driver. Needs `vp run build` first, and the Bun that tools/bun pins.
import { cpSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, test } from "vite-plus/test";
import { pinnedBunVersion, runBunApp } from "../support/bun.ts";
import { installPacked } from "../support/packed.ts";
import { scratchDirs } from "../support/scratch.ts";

const fixtures = new URL("../fixtures/", import.meta.url).pathname;
const migration = new URL(
  "../../site/snippets/pages/better-auth/migrations/0001_create_better_auth.sql",
  import.meta.url,
).pathname;
const scratch = scratchDirs();

describe("the built /better-auth entry under Bun", () => {
  let body: Record<string, unknown>;

  beforeAll(() => {
    const app = installPacked(scratch, "bun-better-auth-", ["better-auth"]);
    // The app's files sit as they do in tests/fixtures, so the app's import of the flow resolves.
    cpSync(join(fixtures, "bun"), join(app, "bun"), { recursive: true });
    cpSync(join(fixtures, "better-auth-flow.ts"), join(app, "better-auth-flow.ts"));
    body = runBunApp(app, "bun/better-auth-app.ts", {
      DATABASE_URL: join(app, "app.sqlite3"),
      MIGRATION: migration,
    });
  }, 120_000);

  test("runs under the pinned Bun, without an error", () => {
    expect(body["error"]).toBeUndefined();
    expect(body["bun"]).toBe(pinnedBunVersion());
  });

  test("signs a person up", () => {
    expect(body["signedUp"]).toBe(200);
  });

  test("signs a person in once they have signed up", () => {
    expect(body["signedIn"]).toBe(200);
  });

  test("reads a signed-in person's session back from its cookie", () => {
    expect(body["sessionEmail"]).toBe("jane@example.com");
  });
});
