// The Worker a D1 contender runs in: a GET answers with the operations it has, and a POST performs the one it names, once, and answers with its result and what it sent, or with how long it took.
import { withEnv } from "cloudflare:workers";
import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import type { Inputs, OperationName } from "../operations.ts";
import { asPlain } from "../plain.ts";
import { counted, type Sent } from "./count-trips.ts";
import type { D1Operation, OpenD1Contender } from "./contender.ts";
import {
  type CheckAnswer,
  type CheckRequest,
  reviveDates,
  type TimeAnswer,
  type TimeRequest,
} from "./messages.ts";

export interface Env {
  DB: D1Database;
  /** What a request must carry, once deployed. Locally there's none. */
  TOKEN?: string;
}

async function check(
  open: OpenD1Contender,
  { operation: name, input }: CheckRequest,
  env: Env,
): Promise<CheckAnswer> {
  const sent: Sent = { queries: 0, roundTrips: 0, reads: [] };
  const DB = counted(env.DB, sent);
  // An ORM that finds the binding by its name is counted too.
  return withEnv({ ...env, DB }, async () => {
    const { operations } = open(DB);
    // The harness pairs each operation with its own input, which a request can't say.
    const operation = operations[name] as D1Operation<Inputs[OperationName]>;
    const result = await operation.run(input);
    const { queries, roundTrips } = sent; // before plain(), which may ask for more
    const reads = [...sent.reads];
    return {
      result: asPlain((await operation.plain?.(result)) ?? result),
      queries,
      roundTrips,
      expectedQueries: operation.queries,
      expectedRoundTrips: operation.roundTrips,
      rowsRead: await rowsReadBy(reads),
    };
  });
}

/** Sends each query again, since not every way of sending one says how many rows it read. */
async function rowsReadBy(reads: readonly D1PreparedStatement[]): Promise<number> {
  let rows = 0;
  for (const read of reads) rows += (await read.run()).meta.rows_read;
  return rows;
}

let hasRun = false;

/**
 * Times an operation as a request pays for it: opening the ORM, which its documentation does for
 * each one, then the operation. A deployed Worker's clock stands still except when it waits, so a
 * tiny query at the end moves it past what the ORM did with its last result. A second one times the
 * round trip that adds.
 */
async function time(
  open: OpenD1Contender,
  { operation: name, input, lastSeededId }: TimeRequest,
  { DB }: Env,
): Promise<TimeAnswer> {
  const isFirst = !hasRun;
  hasRun = true;
  const started = performance.now();
  const operation = open(DB).operations[name] as D1Operation<Inputs[OperationName]>;
  await operation.run(input);
  const { meta } = await DB.prepare("SELECT 1").run();
  const ended = performance.now();
  await DB.prepare("SELECT 1").run();
  const tripMs = performance.now() - ended;
  if (lastSeededId !== undefined) {
    await DB.prepare("DELETE FROM authors WHERE id > ?").bind(lastSeededId).run();
  }
  const servedBy = meta as { served_by_colo?: string; served_by_region?: string };
  const region = [servedBy.served_by_colo, servedBy.served_by_region].filter(Boolean).join(" in ");
  return { ms: ended - started, tripMs, isFirst, region: region || undefined };
}

/** A Worker that performs the operations of the contender `open` opens. */
export function serve(open: OpenD1Contender) {
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      // Deployed, it's on the public internet.
      if (
        env.TOKEN !== undefined &&
        request.headers.get("authorization") !== `Bearer ${env.TOKEN}`
      ) {
        return new Response("Not found", { status: 404 });
      }
      try {
        if (request.method === "GET") {
          return Response.json(Object.keys(open(env.DB).operations));
        }
        const asked = JSON.parse(await request.text(), reviveDates) as CheckRequest | TimeRequest;
        return Response.json(
          asked.ask === "time" ? await time(open, asked, env) : await check(open, asked, env),
        );
      } catch (error) {
        // The stack goes to the Worker's log only: once deployed, anyone could read the response.
        console.error(error);
        const message = error instanceof Error ? error.message : "It threw something else";
        return new Response(message, { status: 500 });
      }
    },
  };
}
