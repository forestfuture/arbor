import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import guide, { type Env } from "../../../site/worker/index.ts";
import { createTestDatabase, type TestDatabase } from "../../support/d1.ts";

// The guide's readers rate each page, and may say why; the guide's Worker keeps every answer in
// the arbor-docs-feedback D1 database (#245).
const migration = new URL("../../../site/migrations/0001_feedback.sql", import.meta.url);

/**
 * The built site's HTML files, by path, which `ASSETS` serves with 200. The 404 page is one of
 * them, at `/404`, though it isn't a page of the guide.
 */
const pages = new Set(["/", "/models", "/querying", "/404"]);

/**
 * `ASSETS` serving the built guide: its pages as HTML, `/llms.txt` as text, and the 404 page for
 * anything else.
 */
const assets: Env["ASSETS"] = {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/llms.txt") {
      return new Response("# Arbor", { headers: { "content-type": "text/plain" } });
    }
    return new Response("<!doctype html>", {
      status: pages.has(pathname) ? 200 : 404,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
};

/** A reader's "yes" for the guide's Models page, as Blume sends it. */
const modelsPage = { helpful: "yes", path: "/models", title: "Models" };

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

/** The headers a reader's browser sends with a guide page's post. */
const reader = {
  origin: "https://arbor.forestfuture.dev",
  "cf-connecting-ip": "203.0.113.7",
  "user-agent": "Mozilla/5.0 (Reader)",
};

/**
 * A reader's answer, as the guide's forwarding script posts it, with `headers` in place of the
 * reader's own.
 */
function post(
  body: unknown,
  limit = unlimited,
  headers: Record<string, string> = reader,
): Promise<Response> {
  const request = new Request("https://arbor.forestfuture.dev/api/feedback", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers,
  });
  return guide.fetch(request, env(limit));
}

/** A rate limit that's spent, and records the key each post was counted under. */
function spentLimit(keys: string[]): Env["FEEDBACK_LIMIT"] {
  return {
    limit: async ({ key }) => {
      keys.push(key);
      return { success: false };
    },
  };
}

async function rows() {
  const { results } = await db
    .prepare("SELECT path, title, helpful, comment FROM feedback ORDER BY id")
    .all();
  return results;
}

describe("POST /api/feedback", () => {
  test("keeps a reader's rating of a page", async () => {
    const response = await post({ event: "feedback", props: modelsPage });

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

  test.each([
    ["a body that isn't JSON", "helpful=yes"],
    ["JSON that isn't an event", null],
    ["an event other than a rating or a comment", { event: "search", props: modelsPage }],
    [
      "a rating that's neither yes nor no",
      { event: "feedback", props: { ...modelsPage, helpful: "maybe" } },
    ],
    ["a rating with no path", { event: "feedback", props: { helpful: "yes", title: "Models" } }],
    ["a rating with no title", { event: "feedback", props: { helpful: "yes", path: "/models" } }],
    ["a comment event with no comment", { event: "feedback_comment", props: modelsPage }],
    [
      "a comment that isn't text",
      { event: "feedback_comment", props: { ...modelsPage, comment: 42 } },
    ],
    [
      "a comment longer than Blume's 1,000 characters",
      { event: "feedback_comment", props: { ...modelsPage, comment: "x".repeat(1001) } },
    ],
    [
      "a title longer than 200 characters",
      { event: "feedback", props: { ...modelsPage, title: "x".repeat(201) } },
    ],
  ])("refuses %s as a bad request, and keeps nothing", async (_, body) => {
    const response = await post(body);

    expect([response.status, await rows()]).toEqual([400, []]);
  });

  test("keeps a title and comment without control characters a terminal would act on", async () => {
    const response = await post({
      event: "feedback_comment",
      props: {
        ...modelsPage,
        title: "Models\u001b[2J",
        comment: "Clear\u001b]52;c;aGk=\u0007 page\r\n\tThanks\u009b",
      },
    });

    expect([response.status, await rows()]).toEqual([
      204,
      [
        {
          ...modelsPage,
          title: "Models[2J",
          helpful: 1,
          comment: "Clear]52;c;aGk= page\n\tThanks",
        },
      ],
    ]);
  });

  test("refuses a body over 8 KB with 413, and keeps nothing", async () => {
    const response = await post({
      event: "feedback_comment",
      props: { ...modelsPage, comment: "x".repeat(8 * 1024) },
    });

    expect([response.status, await rows()]).toEqual([413, []]);
  });

  test("stops reading a body that declares no length once it passes 8 KB", async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        if (pulled > 100) controller.close();
        else controller.enqueue(new Uint8Array(1024).fill(120));
      },
    });
    const request = new Request("https://arbor.forestfuture.dev/api/feedback", {
      method: "POST",
      body,
      headers: reader,
      duplex: "half",
    } as RequestInit);

    const response = await guide.fetch(request, env());

    expect([response.status, pulled < 20]).toEqual([413, true]);
  });

  test("keeps the longest comment Blume sends, in characters of three bytes each", async () => {
    const comment = "語".repeat(1000);

    const response = await post({ event: "feedback_comment", props: { ...modelsPage, comment } });

    expect([response.status, await rows()]).toEqual([
      204,
      [{ ...modelsPage, helpful: 1, comment }],
    ]);
  });

  test.each([
    ["a path the guide has no page at", "/nowhere"],
    ["a file that isn't a page", "/llms.txt"],
    ["the 404 page", "/404"],
    ["a path that names another host", "//example.com/models"],
    ["a path that isn't from the site's root", "models"],
    ["a page's path with a query", "/models?ref=elsewhere"],
    ["a page's path with a fragment", "/models#top"],
    ["a path that reaches a page through a dot segment", "/querying/../models"],
    ["a path that reaches a page through an encoded dot segment", "/querying/%2e%2e/models"],
    ["a path that a backslash turns into another host", "/\\example.com/models"],
    ["a path with a tab in it", "/\t/models"],
    ["a path that isn't a URL", "/\\["],
  ])("refuses %s with 404, and keeps nothing", async (_, path) => {
    const response = await post({ event: "feedback", props: { ...modelsPage, path } });

    expect([response.status, await rows()]).toEqual([404, []]);
  });

  test("sets no cookie, whether it keeps an answer or refuses one", async () => {
    const kept = await post({ event: "feedback", props: modelsPage });
    const refused = await post("not JSON");

    expect([kept.headers.get("set-cookie"), refused.headers.get("set-cookie")]).toEqual([
      null,
      null,
    ]);
  });

  test("keeps neither the reader's IP address nor their user agent", async () => {
    await post({ event: "feedback", props: modelsPage });

    const { results } = await db.prepare("SELECT * FROM feedback").all();
    expect(JSON.stringify(results)).not.toMatch(/203\.0\.113\.7|Mozilla/);
  });

  test("refuses a client over the rate limit with 429, counting by its IP address", async () => {
    const keys: string[] = [];

    const response = await post({ event: "feedback", props: modelsPage }, spentLimit(keys));

    expect([response.status, keys, await rows()]).toEqual([429, ["203.0.113.7"], []]);
  });

  test.each([
    ["written short", "2001:db8:1:2::7", "2001:db8:1:2::/64"],
    ["written in full", "2001:0db8:0001:0002:0000:0000:0000:0007", "2001:db8:1:2::/64"],
    ["in capitals", "2001:DB8:1:2:FFFF:FFFF:FFFF:FFFF", "2001:db8:1:2::/64"],
    ["with zeros in its network", "2001:db8::7", "2001:db8:0:0::/64"],
    ["with an IPv4 address at its end", "::ffff:192.0.2.7", "0:0:0:0::/64"],
  ])("counts an IPv6 client %s by its /64 network", async (_, address, network) => {
    const keys: string[] = [];
    const headers = { ...reader, "cf-connecting-ip": address };

    await post({ event: "feedback", props: modelsPage }, spentLimit(keys), headers);

    expect(keys).toEqual([network]);
  });

  test.each([
    ["a post another site's page makes", { ...reader, origin: "https://elsewhere.example" }],
    [
      "a post from the guide's other scheme",
      { ...reader, origin: "http://arbor.forestfuture.dev" },
    ],
    ["a post with no Origin header", { "cf-connecting-ip": reader["cf-connecting-ip"] }],
  ])("refuses %s with 403, before counting it, and keeps nothing", async (_, headers) => {
    const keys: string[] = [];

    const response = await post(
      { event: "feedback", props: modelsPage },
      spentLimit(keys),
      headers,
    );

    expect([response.status, keys, await rows()]).toEqual([403, [], []]);
  });
});

describe("every other request to the guide", () => {
  test.each([
    ["a page", "/models", 200],
    ["a path with no page", "/nowhere", 404],
    ["a path under the endpoint's", "/api/feedback/more", 404],
  ])("gets what the built site answers for %s", async (_, path, status) => {
    const response = await guide.fetch(new Request(`https://arbor.forestfuture.dev${path}`), env());

    expect(response.status).toBe(status);
  });
});
