// The built package in workerd (#10): its packed tarball, imported by name in a Worker that
// Wrangler bundles as an app's is, run by Miniflare on a real D1. Needs `vp run build` first.
import type { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { startMiniflare } from "../support/miniflare.ts";
import { installPacked } from "../support/packed.ts";
import { scratchDirs } from "../support/scratch.ts";
import { bundleWorker, workerCompatibility } from "../support/wrangler.ts";

const fixture = new URL("../fixtures/workerd/built/", import.meta.url).pathname;
const scratch = scratchDirs();

describe("the built package in workerd", () => {
  let mf: Miniflare;
  let body: Record<string, unknown>;

  beforeAll(async () => {
    mf = startMiniflare({
      main: bundleWorker(installPacked(scratch, "built-package-"), fixture, "built-package"),
      compatibilityDate: workerCompatibility.date,
      compatibilityFlags: workerCompatibility.flags,
      d1: { DB: "DB" },
      vars: { ARBOR_ENCRYPTION_KEY: "an-encryption-key-of-at-least-32-bytes" },
    });
    const db = await mf.getD1Database("DB");
    await db.exec("CREATE TABLE products (id INTEGER PRIMARY KEY, title TEXT NOT NULL)");
    await db.exec(
      "CREATE TABLE reviews (id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL, body TEXT NOT NULL)",
    );
    await db.exec("CREATE TABLE contacts (id INTEGER PRIMARY KEY, email TEXT, ssn TEXT)");
    await db.prepare("INSERT INTO products (id, title) VALUES (1, 'Lamp')").run();
    const response = await mf.dispatchFetch("http://localhost/");
    body = (await response.json()) as Record<string, unknown>;
  }, 120_000);
  afterAll(async () => {
    await mf?.dispose();
  });

  test("answers without an error", () => {
    expect(body["error"]).toBeUndefined();
  });

  test("a Model's static query uses its binding from cloudflare:workers", () => {
    expect(body["found"]).toBe("Lamp");
  });

  test("withDatabase's database serves the Models' write and its read back", () => {
    expect(body["readBack"]).toBe("Sturdy");
    expect(body["heard"]).toBeGreaterThan(0);
  });

  test("includes loads an association", () => {
    expect(body["reviews"]).toEqual(["Sturdy"]);
  });

  test("an encrypted attribute is stored as ciphertext under the Worker's ARBOR_ENCRYPTION_KEY", () => {
    expect(body["ssn"]).toBe("123-45-6789");
    expect(body["storedContact"]).toMatch(/"arbor1d\.[^"]+".*"arbor1r\.[^"]+"/);
    expect(body["storedContact"]).not.toContain("jane");
  });

  test("a Model's class name survives Wrangler's bundle", () => {
    expect(body["className"]).toBe("Product");
  });
});
