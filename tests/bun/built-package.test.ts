// The built package under Bun (#695): its packed tarball, imported by name in an app that Bun runs on a SQLite file through /sqlite's node:sqlite driver. Needs `vp run build` first, and the Bun that tools/bun pins.
import { cpSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, test } from "vite-plus/test";
import { pinnedBunVersion, runBunApp } from "../support/bun.ts";
import { installPacked } from "../support/packed.ts";
import { scratchDirs } from "../support/scratch.ts";

const fixture = new URL("../fixtures/bun/", import.meta.url).pathname;
const scratch = scratchDirs();

describe("the built package under Bun", () => {
  let body: Record<string, unknown>;

  beforeAll(() => {
    const app = installPacked(scratch, "bun-package-");
    cpSync(fixture, app, { recursive: true });
    body = runBunApp(app, "app.ts", {
      DATABASE_URL: join(app, "app.sqlite3"),
      ARBOR_ENCRYPTION_KEY: "an-encryption-key-of-at-least-32-bytes",
    });
  }, 120_000);

  test("runs under the pinned Bun, without an error", () => {
    expect(body["error"]).toBeUndefined();
    expect(body["bun"]).toBe(pinnedBunVersion());
  });

  test("a Model created from its binding's file is found again", () => {
    expect(body["found"]).toBe("Lamp");
  });

  test("a batch writes all of its rows, and one that breaks a unique key writes none", () => {
    expect(body["committed"]).toBe(2);
    expect(body["batchRefused"]).toBe(true);
    expect(body["titles"]).toEqual(["Lamp", "Desk", "Chair"]);
  });

  test("an encrypted attribute is stored as ciphertext under ARBOR_ENCRYPTION_KEY", () => {
    expect(body["ssn"]).toBe("123-45-6789");
    expect(body["storedContact"]).toMatch(/"arbor1d\.[^"]+".*"arbor1r\.[^"]+"/);
    expect(body["storedContact"]).not.toContain("jane");
  });

  test("a create that breaks a unique key throws RecordNotUnique", () => {
    expect(body["createRefused"]).toBe(true);
  });
});
