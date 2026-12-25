// The calls of Cloudflare's API that a run on deployed Workers makes (d1-remote.ts), in one account.

export interface Cloudflare {
  /** Whether the account has a workers.dev subdomain, which its Workers' addresses are on. */
  hasSubdomain(): Promise<boolean>;
  /** The names of the account's Workers. */
  workers(): Promise<string[]>;
  /** The databases whose names hold `name`. */
  databases(name: string): Promise<{ id: string; name: string }[]>;
  /** Creates a database near `location`, one of D1's location hints, and returns its ID. */
  createDatabase(name: string, location: string): Promise<string>;
  /** Runs one statement. */
  query(databaseId: string, sql: string): Promise<void>;
  /** The data center the database answers from, by its airport's code, when Cloudflare says. */
  dataCenterOf(databaseId: string): Promise<string | undefined>;
  deleteWorker(name: string): Promise<void>;
  deleteDatabase(id: string): Promise<void>;
}

interface Answer {
  success?: boolean;
  errors?: { code: number; message: string }[];
  result?: unknown;
}

interface Account {
  account: string;
  token: string;
  /** Where the API is, for a test's stand-in. */
  api?: string | undefined;
}

/** Sends the account's API a request, and returns its result, or throws what Cloudflare said. */
async function send(
  { account, token, api = "https://api.cloudflare.com/client/v4" }: Account,
  method: string,
  path: string,
  body?: object,
): Promise<unknown> {
  const response = await fetch(`${api}/accounts/${account}/${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    ...(body && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await response.text();
  if (method === "DELETE" && (response.ok || response.status === 404)) return undefined;
  let answer: Answer = {};
  try {
    answer = JSON.parse(text) as Answer;
  } catch {
    // Not from the API itself: the status below says what there is to say.
  }
  if (response.ok && answer.success === true) return answer.result;
  const errors = (answer.errors ?? []).map(({ code, message }) => `${message} (${code})`);
  throw new Error(
    `Cloudflare answered ${response.status} to ${method} ${path.split("?")[0]}. ${errors.join(", ")}`.trim(),
  );
}

export function cloudflare(account: Account): Cloudflare {
  const call = (method: string, path: string, body?: object) => send(account, method, path, body);
  return {
    hasSubdomain: async () => {
      try {
        const found = (await call("GET", "workers/subdomain")) as { subdomain?: string } | null;
        return Boolean(found?.subdomain);
      } catch (error) {
        // Cloudflare's code for an account without one.
        if ((error as Error).message.includes("(10007)")) return false;
        throw error;
      }
    },
    workers: async () =>
      ((await call("GET", "workers/scripts")) as { id: string }[]).map(({ id }) => id),
    databases: async (name) => {
      const path = `d1/database?name=${encodeURIComponent(name)}&per_page=1000`;
      const found = (await call("GET", path)) as { uuid: string; name: string }[];
      return found.map((each) => ({ id: each.uuid, name: each.name }));
    },
    createDatabase: async (name, location) => {
      const body = { name, primary_location_hint: location };
      return ((await call("POST", "d1/database", body)) as { uuid: string }).uuid;
    },
    query: async (id, sql) => {
      await call("POST", `d1/database/${id}/query`, { sql });
    },
    dataCenterOf: async (id) => {
      const answers = await call("POST", `d1/database/${id}/query`, { sql: "SELECT 1" });
      const [answer] = answers as { meta?: { served_by_colo?: string } }[];
      return answer?.meta?.served_by_colo;
    },
    deleteWorker: async (name) => {
      await call("DELETE", `workers/scripts/${name}?force=true`);
    },
    deleteDatabase: async (id) => {
      await call("DELETE", `d1/database/${id}`);
    },
  };
}
