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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname !== endpoint) return env.ASSETS.fetch(request);
    const { props } = JSON.parse(await request.text());
    await env.FEEDBACK.prepare(
      "INSERT INTO feedback (path, title, helpful, comment) VALUES (?, ?, ?, ?)",
    )
      .bind(props.path, props.title, props.helpful === "yes" ? 1 : 0, props.comment ?? null)
      .run();
    return new Response(null, { status: 204 });
  },
};
