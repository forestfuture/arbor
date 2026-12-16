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

const endpoint = "/api/feedback";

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
  const answer = read(JSON.parse(await request.text()));
  await store(answer, env);
  return new Response(null, { status: 204 });
}

/** The answer in a posted event. */
function read(event: { props: Record<string, string> }): Answer {
  const { props } = event;
  return {
    path: props.path!,
    title: props.title!,
    helpful: props.helpful === "yes",
    comment: props.comment ?? null,
  };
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
