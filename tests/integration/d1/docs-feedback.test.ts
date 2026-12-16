import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import guide, { type Env } from "../../../site/worker/index.ts";
import { createTestDatabase, type TestDatabase } from "../../support/d1.ts";

// The guide's readers rate each page, and may say why; the guide's Worker keeps every answer in
// the arbor-docs-feedback D1 database (#245).
const migration = new URL("../../../site/migrations/0001_feedback.sql", import.meta.url);

/** The guide's pages, by path: the built site's HTML files, which `ASSETS` serves. */
const pages = new Set(["/", "/models", "/querying"]);

/** `ASSETS` serving the built guide: its pages as HTML, and the 404 page for anything else. */
const assets: Env["ASSETS"] = {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const status = pages.has(pathname) ? 200 : 404;
    return new Response("<!doctype html>", {
      status,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
};

/** A rate limit that lets everyone through. */
const unlimited: Env["FEEDBACK_LIMIT"] = { limit: async () => ({ success: true }) };

let db: TestDatabase;
let dispose: () => Promise<void>;

beforeAll(async () => {
  ({ db, dispose } = await createTestDatabase(migration));
});

afterAll(() => dispose());

beforeEach(async () => {
  await db.exec("DELETE FROM feedback");
});

function env(limit = unlimited): Env {
  return { FEEDBACK: db, ASSETS: assets, FEEDBACK_LIMIT: limit };
}

/** A reader's answer, as the guide's forwarding script posts it. */
function post(body: unknown, limit = unlimited): Promise<Response> {
  const request = new Request("https://arbor.forestfuture.dev/api/feedback", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "cf-connecting-ip": "203.0.113.7" },
  });
  return guide.fetch(request, env(limit));
}

async function rows() {
  const { results } = await db
    .prepare("SELECT path, title, helpful, comment FROM feedback ORDER BY id")
    .all();
  return results;
}

describe("POST /api/feedback", () => {
  test("keeps a reader's rating of a page", async () => {
    const response = await post({
      event: "feedback",
      props: { helpful: "yes", path: "/models", title: "Models" },
    });

    expect(response.status).toBe(204);
    expect(await rows()).toEqual([{ path: "/models", title: "Models", helpful: 1, comment: null }]);
  });

  test("keeps a reader's comment on a page as its own row, with the rating it came with", async () => {
    const response = await post({
      event: "feedback_comment",
      props: { helpful: "no", path: "/querying", title: "Querying", comment: "Show joins." },
    });

    expect(response.status).toBe(204);
    expect(await rows()).toEqual([
      { path: "/querying", title: "Querying", helpful: 0, comment: "Show joins." },
    ]);
  });

  test("refuses a method other than POST, naming POST", async () => {
    const response = await guide.fetch(
      new Request("https://arbor.forestfuture.dev/api/feedback"),
      env(),
    );

    expect([response.status, response.headers.get("allow")]).toEqual([405, "POST"]);
  });
});
