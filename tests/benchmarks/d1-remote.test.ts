// `vp run bench:d1:remote` (#976), with stand-ins for Cloudflare's API, the deployed Workers and Wrangler's deploy. Nothing here reaches Cloudflare. The local check before it is the real one.
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { describe, test, type TestContext, vi } from "vite-plus/test";
import type { TimeRequest } from "../../tools/benchmarks/harness/d1/messages.ts";
import type { D1Run } from "../../tools/benchmarks/harness/run-file.ts";
import { scratchDirs } from "../support/scratch.ts";
import { startWithStandIns } from "./stand-ins.ts";

const scratch = scratchDirs();

const apiToken = "the-account's-token";
/** What follows `arbor-bench-` in the names of a run that started that long ago. */
const stampOf = (msAgo: number) =>
  `${new Date(Date.now() - msAgo).toISOString().replaceAll(/\D/g, "").slice(0, 14)}-0a1b2c`;

interface Reply {
  status: number;
  body: unknown;
}

/** An account: what it holds, and the calls that changed it. */
interface Config {
  name: string;
  vars: { TOKEN: string };
  placement: { region: string };
}

class StandIn {
  readonly workers = new Set(["my-app", "arbor-bench-mine"]);
  readonly databases = new Map([["id-of-my-data", "my-data"]]);
  readonly calls: string[] = [];
  /** Where its new database is. */
  dataCenter = "SJC";
  /** The name of the database it was last asked for. */
  askedFor = "";
  /** Each deployed Worker's config. */
  readonly configs = new Map<string, Config>();
  readonly timed: { contender: string; request: TimeRequest }[] = [];
  /** Answers a call in place of the stand-in, when it returns something. */
  instead: (call: string) => Reply | undefined = () => undefined;

  api(method: string, path: string, body: string): Reply {
    const call = `${method} ${path}`;
    if (method !== "GET") this.calls.push(call);
    if (call === "POST /accounts/an-account/d1/database") {
      this.askedFor = (JSON.parse(body) as { name: string }).name;
    }
    const own = this.instead(call);
    if (own !== undefined) return own;
    const ok = (result: unknown) => ({ status: 200, body: { success: true, result } });
    const [, kind, id] =
      /^\/accounts\/an-account\/(workers\/scripts|workers\/subdomain|d1\/database)\/?([^/?]*)/.exec(
        path,
      )!;
    if (kind === "workers/subdomain") return ok({ subdomain: "a-subdomain" });
    if (kind === "workers/scripts") {
      if (method === "GET") return ok([...this.workers].map((each) => ({ id: each })));
      this.workers.delete(id!);
      return ok(null);
    }
    return ok(this.#database(method, id!));
  }

  #database(method: string, id: string): unknown {
    if (method === "GET") return [...this.databases].map(([uuid, name]) => ({ uuid, name }));
    if (method === "DELETE") this.databases.delete(id);
    if (method !== "POST") return [];
    if (id !== "") return [{ meta: { served_by_colo: this.dataCenter } }];
    this.databases.set("a-new-id", this.askedFor);
    return { uuid: "a-new-id" };
  }

  /** What Wrangler's stand-in calls. */
  deploy(config: string): Reply {
    const deployed = JSON.parse(config) as Config;
    this.calls.push(`deploy ${deployed.name}`);
    this.configs.set(deployed.name, deployed);
    this.workers.add(deployed.name);
    return { status: 200, body: "" };
  }

  worker(name: string, request: IncomingMessage, body: string): Reply {
    const { TOKEN } = this.configs.get(name)!.vars;
    if (request.headers.authorization !== `Bearer ${TOKEN}`) return { status: 404, body: "" };
    if (request.method === "GET") return { status: 200, body: [] };
    const contender = /^arbor-bench-\d+-[0-9a-f]+-(.*)$/.exec(name)![1]!;
    const asked = JSON.parse(body) as TimeRequest;
    this.timed.push({ contender, request: asked });
    const own = this.instead(`time ${contender} ${asked.operation}`);
    if (own !== undefined) return own;
    const isFirst = this.timed.filter((each) => each.contender === contender).length === 1;
    const ms = { d1: 15, arbor: 17, drizzle: 16, "prisma-7": 25 }[contender]!;
    return { status: 200, body: { ms, tripMs: 5, isFirst, region: "WNAM" } };
  }
}

const bodyOf = async (request: IncomingMessage) => {
  let body = "";
  for await (const chunk of request.setEncoding("utf8")) body += chunk;
  return body;
};

/** Starts the stand-in account's server, and returns its address. */
async function listening(account: StandIn, { onTestFinished }: TestContext): Promise<string> {
  const answer = async (request: IncomingMessage, response: ServerResponse) => {
    const body = await bodyOf(request);
    const [, root, rest] = /^\/(\w+)(.*)$/.exec(request.url!)!;
    let reply: Reply;
    if (root === "api") reply = account.api(request.method!, rest!, body);
    else if (root === "deploy") reply = account.deploy(body);
    else reply = account.worker(rest!.slice(1), request, body);
    response.writeHead(reply.status, { "cf-placement": "remote-SEA" });
    response.end(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body));
  };
  const server = createServer((request, response) => {
    // A mistake here fails the run at once, rather than leaving it waiting.
    answer(request, response).catch((error: unknown) => {
      response.writeHead(400).end(String(error));
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function remote(
  context: TestContext,
  {
    options = [],
    account = new StandIn(),
    wrangler = "",
    env = {},
  }: {
    options?: string[];
    account?: StandIn;
    /** Shell code run before the stand-in deploys, with the config's path in `$3`. */
    wrangler?: string;
    env?: NodeJS.ProcessEnv;
  } = {},
) {
  const folder = scratch("d1-remote-");
  const file = join(folder, "run.json");
  const url = await listening(account, context);
  const started = startWithStandIns({
    script: "d1-remote.ts",
    onFinished: context.onTestFinished,
    options: ["--no-open", "--samples", "5", "--file", file, ...options],
    folder,
    programs: {
      wrangler: `${wrangler}
curl -sf --data-binary @"$3" "${url}/deploy" || exit 1
name=$(basename "$3" .json)
echo '{"type":"wrangler-session"}' > "$WRANGLER_OUTPUT_FILE_PATH"
echo "{\\"type\\":\\"deploy\\",\\"targets\\":[\\"${url}/worker/$name\\"]}" >> "$WRANGLER_OUTPUT_FILE_PATH"`,
    },
    env: {
      ...process.env,
      CLOUDFLARE_ACCOUNT_ID: "an-account",
      CLOUDFLARE_API_TOKEN: apiToken,
      CLOUDFLARE_API_BASE_URL: `${url}/api`,
      ...env,
    },
  });
  return { ...started, account, file };
}

const readD1Run = (file: string) => JSON.parse(readFileSync(file, "utf8")) as D1Run;

/** Only what the account held before a run is left. */
function expectNothingLeft(account: StandIn, { expect }: TestContext) {
  expect([...account.workers]).toEqual(["my-app", "arbor-bench-mine"]);
  expect([...account.databases.values()]).toEqual(["my-data"]);
}

// Side by side, since each waits for the local check first.
describe.concurrent("vp run bench:d1:remote", () => {
  // The stand-in's times are 5 ms more than these: its round trip, which is taken off.
  test("times every contender, writes the run, then deletes what it made", async (context) => {
    const { expect } = context;
    const { ended, account, file } = await remote(context);

    const { code, output, errors } = await ended;
    expect(code, errors).toBe(0);
    const run = readD1Run(file);
    expect(run).toMatchObject({
      database: "d1",
      regions: ["WNAM"],
      placements: ["remote-SEA"],
      roundTripMs: 5,
      overLimit: [],
    });
    expect(run.results).toHaveLength(21);
    const twoLevels = run.results.filter(({ operation }) => operation === "load-two-levels");
    expect(
      twoLevels.map((each) => [each.contender, each.p50Ms, each.relative.p50, each.roundTrips]),
    ).toEqual([
      ["d1", 10, 1, 1],
      ["arbor", 12, 1.2, 1],
      ["drizzle", 11, 1.1, 1],
      ["prisma-7", 20, 2, 8],
    ]);
    expect(existsSync(file.replace(".json", ".html"))).toBe(true);
    expect(output).toContain("Deleted arbor-bench-");
    expect(output + errors).not.toContain(apiToken);
    expectNothingLeft(account, context);
  });

  test("leaves out the first timing of each Worker, which pays for its start", async (context) => {
    const { expect } = context;
    const { ended, file } = await remote(context);
    await ended;

    const samples = readD1Run(file).results.map((each) => each.samples);

    expect(samples.filter((each) => each === 4)).toHaveLength(4);
    expect(samples.filter((each) => each === 5)).toHaveLength(17);
  });

  test("gives every contender the same inputs, and asks for writes to be deleted", async (context) => {
    const { expect } = context;
    const { ended, account } = await remote(context);
    await ended;

    const inputsOf = (contender: string) =>
      account.timed
        .filter((each) => each.contender === contender && each.request.operation !== "create")
        .map(({ request }) => request);

    expect(inputsOf("d1")).toHaveLength(25);
    for (const contender of ["arbor", "drizzle", "prisma-7"]) {
      expect(inputsOf(contender)).toEqual(inputsOf("d1"));
    }
    const writes = account.timed.filter(({ request }) =>
      ["insert", "create"].includes(request.operation),
    );
    expect(writes.every(({ request }) => request.lastSeededId === 300)).toBe(true);
  });

  test("deletes what an earlier run left, but not what a run may still be using", async (context) => {
    const { expect } = context;
    const account = new StandIn();
    const old = `arbor-bench-${stampOf(2 * 60 * 60 * 1000)}`;
    const recent = `arbor-bench-${stampOf(10 * 60 * 1000)}`;
    for (const name of [old, recent]) {
      account.workers.add(`${name}-arbor`);
      account.databases.set(`id-of-${name}`, name);
    }

    const { ended } = await remote(context, { account });

    expect((await ended).output).toContain(`Deleted an earlier run's ${old}-arbor, ${old}`);
    expect([...account.workers]).toEqual(["my-app", "arbor-bench-mine", `${recent}-arbor`]);
    expect([...account.databases.values()]).toEqual(["my-data", recent]);
  });

  test("deletes everything and fails when a deploy fails", async (context) => {
    const { expect } = context;
    const { ended, account, file } = await remote(context, {
      wrangler: 'case "$3" in *drizzle*) exit 1 ;; esac',
    });

    const { code, errors } = await ended;
    expect(code).toBe(1);
    expect(errors).toMatch(/Couldn't deploy arbor-bench-\d+-[0-9a-f]+-drizzle/);
    expect(existsSync(file)).toBe(false);
    // Filling the tables takes much of a day's writes, so it waits until every Worker answers.
    expect(account.calls.filter((call) => call.endsWith("/query"))).toHaveLength(1); // where it is
    expectNothingLeft(account, context);
  });

  test("deletes everything when it's stopped by Ctrl-C while it times", async (context) => {
    const { expect } = context;
    const { child, ended, account } = await remote(context, { options: ["--samples", "90"] });
    await vi.waitFor(() => expect(account.timed.length).toBeGreaterThan(3), 20_000);

    child.kill("SIGINT");

    const { code, errors } = await ended;
    expect(code).toBe(1);
    expect(errors).toContain("Stopped.");
    expect(account.timed.length).toBeLessThan(1890);
    expectNothingLeft(account, context);
  });

  test("deletes a Worker that's being deployed when it's stopped", async (context) => {
    const { expect } = context;
    const { child, ended, account, calls } = await remote(context, {
      wrangler: 'echo deploying >> "$LOG"; sleep 1',
    });
    await vi.waitFor(() => expect(calls()).toEqual(["deploying"]), 20_000);

    child.kill("SIGINT");

    expect((await ended).code).toBe(1);
    expect(account.calls.filter((call) => call.startsWith("deploy"))).toHaveLength(1);
    expectNothingLeft(account, context);
  });

  test("shows a contender that goes over the plan's limit as over it, and times the others", async (context) => {
    const { expect } = context;
    const account = new StandIn();
    account.instead = (call) =>
      call === "time prisma-7 load-two-levels"
        ? { status: 503, body: "error code: 1102" }
        : undefined;

    const { ended, file } = await remote(context, { account });

    expect((await ended).code).toBe(0);
    const run = readD1Run(file);
    expect(run.overLimit).toEqual([{ contender: "prisma-7", operation: "load-two-levels" }]);
    expect(run.results).toHaveLength(20);
  });

  test("fails when a contender keeps failing for another reason, but not when it fails once", async (context) => {
    const { expect } = context;
    const once = new StandIn();
    let failed = 0;
    once.instead = (call) =>
      call === "time arbor insert" && failed++ === 0 ? { status: 500, body: "Oops" } : undefined;
    const always = new StandIn();
    always.instead = (call) =>
      call === "time arbor insert" ? { status: 500, body: "Oops" } : undefined;

    const [first, second] = await Promise.all([
      remote(context, { account: once }).then(({ ended }) => ended),
      remote(context, { account: always }).then(({ ended }) => ended),
    ]);

    expect(first.code).toBe(0);
    // One to find where the database is, 9 to fill the tables, and one to delete what the failed write left.
    expect(once.calls.filter((call) => call.endsWith("/query"))).toHaveLength(11);
    expect(second.code).toBe(1);
    expect(second.errors).toContain("arbor's insert keeps failing: 500 Oops");
    expectNothingLeft(always, context);
  });

  test("tries again when Cloudflare doesn't delete something", async (context) => {
    const { expect } = context;
    const account = new StandIn();
    let refused = 0;
    account.instead = (call) =>
      call.startsWith("DELETE") && refused++ < 2
        ? { status: 500, body: { success: false, errors: [{ code: 7, message: "Not now" }] } }
        : undefined;

    const { ended } = await remote(context, { account });

    const { code, errors } = await ended;
    expect(code).toBe(0);
    expect(errors).toContain("Not now (7)");
    expectNothingLeft(account, context);
  });

  test("deletes a database Cloudflare made though the request failed, once it's listed", async (context) => {
    const { expect } = context;
    const account = new StandIn();
    account.instead = (call) => {
      if (call !== "POST /accounts/an-account/d1/database") return undefined;
      setTimeout(() => account.databases.set("a-late-id", account.askedFor), 3000);
      return { status: 504, body: "Timed out" };
    };

    const { ended } = await remote(context, { account });

    const { code, errors } = await ended;
    expect(code).toBe(1);
    expect(errors).toContain("Cloudflare answered 504 to POST d1/database");
    expect(account.calls.at(-1)).toBe("DELETE /accounts/an-account/d1/database/a-late-id");
    expectNothingLeft(account, context);
  });

  test.for([
    ["SJC", "aws:us-west-1"],
    ["a data center it doesn't know", "aws:us-west-2"],
  ] as const)(
    "places the Workers by the database, in %s",
    async ([dataCenter, region], context) => {
      const account = new StandIn();
      account.dataCenter = dataCenter;

      const { ended } = await remote(context, { account });
      await ended;

      const placed = [...account.configs.values()].map(({ placement }) => placement.region);
      context.expect(placed).toEqual([region, region, region, region]);
    },
  );

  test("creates nothing in an account with no workers.dev subdomain", async (context) => {
    const { expect } = context;
    const account = new StandIn();
    account.instead = (call) =>
      call.endsWith("workers/subdomain")
        ? { status: 404, body: { success: false, errors: [{ code: 10007, message: "None" }] } }
        : undefined;

    const { ended } = await remote(context, { account });

    const { code, errors } = await ended;
    expect(code).toBe(1);
    expect(errors).toContain("no workers.dev subdomain");
    expect(account.calls).toEqual([]);
  });

  test("counts requests over the limit apart from those that failed", async (context) => {
    const { expect } = context;
    const account = new StandIn();
    const bodies = ["Oops", "Oops", "error code: 1102", "error code: 1102"];
    account.instead = (call) => {
      const body = call === "time arbor load-1000" ? bodies.shift() : undefined;
      return body === undefined ? undefined : { status: 503, body };
    };

    const { ended, file } = await remote(context, { account });

    expect((await ended).code).toBe(0);
    const run = readD1Run(file);
    expect(run.overLimit).toEqual([]);
    const timed = run.results.find(
      (each) => each.contender === "arbor" && each.operation === "load-1000",
    );
    expect(timed).toMatchObject({ samples: 1, failed: 4 });
  });

  test("creates nothing when it would use more than its share of the account's day", async (context) => {
    const { expect } = context;
    const { ended, account } = await remote(context, { options: ["--samples", "200"] });

    const { code, errors } = await ended;
    expect(code).toBe(1);
    expect(errors).toContain("Lower --samples");
    expect(account.calls).toEqual([]);
  });

  test("points to the README without a token", async (context) => {
    const { expect } = context;
    const { ended, account } = await remote(context, { env: { CLOUDFLARE_API_TOKEN: "" } });

    const { code, errors } = await ended;
    expect(code).toBe(1);
    expect(errors).toContain("The README says how");
    expect(account.calls).toEqual([]);
  });
});
