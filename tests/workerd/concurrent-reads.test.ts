// Concurrent requests in workerd reading with Model statics and no withDatabase (#219): the binding's own Database is shared by every request, and each request's reads started together go in one batch of their own. Needs `vp run build` first.
import type { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { startMiniflare } from "../support/miniflare.ts";
import { installPacked } from "../support/packed.ts";
import { scratchDirs } from "../support/scratch.ts";
import { bundleWorker, workerCompatibility } from "../support/wrangler.ts";

const fixture = new URL("../fixtures/workerd/concurrent-reads/", import.meta.url).pathname;
const scratch = scratchDirs();

/** How many requests a fresh Worker is sent at once. */
const REQUESTS = 8;

describe("concurrent requests reading on a binding's own Database", () => {
  let mf: Miniflare;
  let answers: unknown[];
  let roundTrips: string[];

  beforeAll(async () => {
    mf = startMiniflare({
      main: bundleWorker(installPacked(scratch, "concurrent-reads-"), fixture, "concurrent-reads"),
      compatibilityDate: workerCompatibility.date,
      compatibilityFlags: workerCompatibility.flags,
      d1: { DB: "DB" },
    });
    const db = await mf.getD1Database("DB");
    await db.exec("CREATE TABLE products (id INTEGER PRIMARY KEY, title TEXT NOT NULL)");
    await db.exec(
      "CREATE TABLE reviews (id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL, body TEXT NOT NULL)",
    );
    const ids = Array.from({ length: REQUESTS }, (_, index) => index + 1);
    await db.batch(
      ids.map((id) =>
        db.prepare("INSERT INTO products (id, title) VALUES (?, ?)").bind(id, `Lamp ${id}`),
      ),
    );
    // Sent at once to a Worker that hasn't run yet, so each first finds its database together.
    answers = await Promise.all(
      ids.map(async (id) => {
        const response = await mf.dispatchFetch(`http://localhost/?id=${id}`);
        // A request workerd cancels answers with its own error page, not JSON.
        return response.ok ? response.json() : response.text();
      }),
    );
    roundTrips = (await (
      await mf.dispatchFetch("http://localhost/round-trips")
    ).json()) as string[];
  }, 120_000);
  afterAll(async () => {
    await mf?.dispose();
  });

  test("each request gets its own records", () => {
    expect(answers).toEqual(
      Array.from({ length: REQUESTS }, (_, index) => ({ title: `Lamp ${index + 1}`, reviews: 0 })),
    );
  });

  // A cold Worker's first reads can reach D1 a turn apart, and then go alone, so how many
  // requests batch depends on timing (#782); a batch holding more than two would hold another
  // request's reads.
  test("no batch holds another request's reads", () => {
    expect(roundTrips.filter((trip) => trip !== "batch of 2" && trip !== "alone")).toEqual([]);
    expect(roundTrips).toContain("batch of 2");
  });
});
