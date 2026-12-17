// The guide's Worker (#245): it keeps each page rating and comment the guide's readers send to /api/feedback, in the arbor-docs-feedback D1 database, and serves the built site for every other request.

/**
 * The bindings `site/wrangler.jsonc` gives the Worker, typed as far as it uses them. The Worker
 * has no dependencies, since the docs deploy job installs only Wrangler, so it types them itself.
 */
export interface Env {
  /** The arbor-docs-feedback database. */
  FEEDBACK: {
    prepare(query: string): { bind(...values: unknown[]): { run(): Promise<unknown> } };
  };
  /** The built site. */
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** How often one client may post. */
  FEEDBACK_LIMIT: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

/** Where a guide page posts its reader's answers. */
export const endpoint = "/api/feedback";

/** Blume's events for a rating and for a comment, the only two the endpoint keeps. */
export const ratingEvent = "feedback";
export const commentEvent = "feedback_comment";

/**
 * The largest body the endpoint reads: a comment is at most 1,000 characters, up to 4 KB in
 * UTF-8, with room for the page's path and title.
 */
const maxBytes = 8 * 1024;

/** The longest comment Blume's box takes, in UTF-16 code units, as a string's length counts. */
const maxComment = 1000;

/** The longest page title kept: the guide's are far shorter. */
const maxTitle = 200;

/** A reader's answer about one page: a rating, and the comment that came with it, if any. */
interface Answer {
  path: string;
  title: string;
  helpful: boolean;
  comment: string | null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname !== endpoint) return env.ASSETS.fetch(request);
    return receive(request, env);
  },
};

/** A POST to the endpoint: the answer it holds, stored, or the reason it was refused. */
async function receive(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return refuse(405, { allow: "POST" });
  if (!isFromTheGuide(request)) return refuse(403);
  if (!(await hasPostsLeft(request, env))) return refuse(429);
  const body = await bodyUpToMax(request);
  if (body === undefined) return refuse(413);
  const answer = answerIn(parse(body));
  if (!answer) return refuse(400);
  if (!(await isPage(answer.path, request, env))) return refuse(404);
  await store(answer, env);
  return new Response(null, { status: 204 });
}

/**
 * Whether a guide page made the post: its `Origin` is the guide's own. A browser sends a page's
 * `Origin` with every POST, and a page can't change it, so another site can't have its visitors
 * post here. A client that isn't a browser can send any `Origin` it likes, which the rate limit
 * is for.
 */
function isFromTheGuide(request: Request): boolean {
  return request.headers.get("origin") === new URL(request.url).origin;
}

/**
 * Whether the client may post again, counted by its IP address. The limiter holds the address only
 * in memory, and nothing stores it.
 */
async function hasPostsLeft(request: Request, env: Env): Promise<boolean> {
  const key = clientKey(request.headers.get("cf-connecting-ip") ?? "");
  return (await env.FEEDBACK_LIMIT.limit({ key })).success;
}

/**
 * What a client's posts are counted under: an IPv4 address whole, and an IPv6 address by its /64
 * network, written `2001:db8:1:2::/64`. A network is usually given a whole /64, so one client can
 * post from any of its addresses.
 */
function clientKey(address: string): string {
  if (!address.includes(":")) return address;
  const [front = "", back = ""] = address.toLowerCase().split("::");
  const [head, tail] = [groups(front), groups(back)];
  const zeros = Array.from({ length: Math.max(0, 8 - head.length - tail.length) }, () => "0");
  const network = [...head, ...zeros, ...tail].slice(0, 4);
  return `${network.map((group) => Number.parseInt(group, 16).toString(16)).join(":")}::/64`;
}

/** The colon-separated groups of part of an IPv6 address, none for an empty part. */
function groups(part: string): string[] {
  return part ? part.split(":") : [];
}

/**
 * The request's body as text, or undefined once it passes `maxBytes`. It's read a chunk at a time
 * and dropped at the chunk that passes, so a large body costs no more than the cap, declared length
 * or not.
 */
async function bodyUpToMax(request: Request): Promise<string | undefined> {
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let [text, size] = ["", 0];
  for (let chunk = await reader?.read(); chunk && !chunk.done; chunk = await reader?.read()) {
    size += chunk.value.byteLength;
    if (size > maxBytes) {
      await reader?.cancel();
      return undefined;
    }
    text += decoder.decode(chunk.value, { stream: true });
  }
  return text + decoder.decode();
}

/** A body's JSON, or undefined when it isn't JSON. */
function parse(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

/**
 * The answer in a posted event: Blume's `{ event, props }`, for a `feedback` rating or a
 * `feedback_comment`. Undefined when the event is anything else, or its properties aren't a
 * rating's.
 */
function answerIn(posted: unknown): Answer | undefined {
  const { event, props } = (posted ?? {}) as { event?: unknown; props?: Record<string, unknown> };
  const { helpful, path, title, comment } = props ?? {};
  if (helpful !== "yes" && helpful !== "no") return undefined;
  if (typeof path !== "string" || !isTextUpTo(title, maxTitle)) return undefined;
  const note = commentIn(event, comment);
  if (note === undefined) return undefined;
  return { path, title: plain(title), helpful: helpful === "yes", comment: note && plain(note) };
}

/**
 * Control characters a terminal acts on, such as an escape that clears the screen or writes the
 * clipboard: C0 but tab and newline, DEL, and C1. `wrangler d1 execute` prints rows unescaped.
 */
// oxlint-disable-next-line no-control-regex -- matching control characters is what it's for
const controls = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/** `text` without control characters, so reading it in a terminal can't act on it. */
function plain(text: string): string {
  return text.replace(controls, "");
}

/**
 * The comment an event carries: null for a rating, the text for a comment, or undefined when the
 * event is neither, or its comment isn't text Blume would send.
 */
function commentIn(event: unknown, comment: unknown): string | null | undefined {
  if (event === ratingEvent) return null;
  return event === commentEvent && isTextUpTo(comment, maxComment) ? comment : undefined;
}

function isTextUpTo(value: unknown, length: number): value is string {
  return typeof value === "string" && value.length <= length;
}

/**
 * Whether the built site serves `path` as a page: an HTML answer with 200 from `ASSETS`, asked on
 * this host. Only a page's own path, as a reader's address bar holds it, can be one. The 404 page
 * is served with 200 at `/404` too, but has no rating.
 */
async function isPage(path: string, request: Request, env: Env): Promise<boolean> {
  const url = pageUrl(path, request.url);
  if (!url || path === "/404") return false;
  const page = await env.ASSETS.fetch(new Request(url, { method: "HEAD" }));
  return page.status === 200 && (page.headers.get("content-type") ?? "").startsWith("text/html");
}

/**
 * `path` on the guide's own host, when it's a path as the URL parser would write it: on this host,
 * with no query or fragment, and nothing the parser changes, such as a dot segment, a backslash or
 * a tab. So the path stored is the one the page check answered for.
 */
function pageUrl(path: string, base: string): URL | undefined {
  try {
    const url = new URL(path, base);
    return url.origin === new URL(base).origin && url.pathname === path ? url : undefined;
  } catch {
    return undefined;
  }
}

async function store(answer: Answer, env: Env): Promise<void> {
  await env.FEEDBACK.prepare(
    "INSERT INTO feedback (path, title, helpful, comment) VALUES (?, ?, ?, ?)",
  )
    .bind(answer.path, answer.title, answer.helpful ? 1 : 0, answer.comment)
    .run();
}

function refuse(status: number, headers?: Record<string, string>): Response {
  return new Response(null, { status, headers });
}
