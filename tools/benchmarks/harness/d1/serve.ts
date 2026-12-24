// The Worker a D1 contender runs in: a GET answers with the operations it has, and a POST performs the one it names, once, and answers with its result and what it sent.
import { withEnv } from "cloudflare:workers";
import type { D1Database } from "@cloudflare/workers-types";
import type { Inputs, OperationName } from "../operations.ts";
import { asPlain } from "../plain.ts";
import { counted } from "./count-trips.ts";
import type { D1Operation, OpenD1Contender } from "./contender.ts";
import { type CheckAnswer, type CheckRequest, reviveDates } from "./messages.ts";

export interface Env {
  DB: D1Database;
}

async function check(
  open: OpenD1Contender,
  { operation: name, input }: CheckRequest,
  env: Env,
): Promise<CheckAnswer> {
  const sent = { queries: 0, roundTrips: 0 };
  const DB = counted(env.DB, sent);
  // An ORM that finds the binding by its name is counted too.
  return withEnv({ ...env, DB }, async () => {
    const { operations } = open(DB);
    // The harness pairs each operation with its own input, which a request can't say.
    const operation = operations[name] as D1Operation<Inputs[OperationName]>;
    const result = await operation.run(input);
    const { queries, roundTrips } = sent; // before plain(), which may ask for more
    return {
      result: asPlain((await operation.plain?.(result)) ?? result),
      queries,
      roundTrips,
      expectedQueries: operation.queries,
      expectedRoundTrips: operation.roundTrips,
    };
  });
}

/** A Worker that performs the operations of the contender `open` opens. */
export function serve(open: OpenD1Contender) {
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      try {
        if (request.method === "GET") {
          return Response.json(Object.keys(open(env.DB).operations));
        }
        const asked = JSON.parse(await request.text(), reviveDates) as CheckRequest;
        return Response.json(await check(open, asked, env));
      } catch (error) {
        // The stack goes to the Worker's log only: once deployed, anyone could read the response.
        console.error(error);
        const message = error instanceof Error ? error.message : "It threw something else";
        return new Response(message, { status: 500 });
      }
    },
  };
}
