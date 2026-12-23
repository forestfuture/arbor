// Counts the queries a contender sends, at `pg`'s client, where every contender's queries pass.
import { createRequire } from "node:module";

interface Client {
  query(this: Client, ...args: unknown[]): unknown;
}

// The one copy of `pg` the contenders share (pnpm-workspace.yaml's override). One that loaded another
// copy would count no queries, and fail its check.
const pg = createRequire(new URL("../contenders/pg/contender.ts", import.meta.url))("pg") as {
  Client: { prototype: Client };
};

/**
 * Runs `work` and counts the queries sent meanwhile on any client. Puts `pg` back as it was after,
 * so no timing includes the counting.
 */
export async function countQueries<T>(
  work: () => Promise<T>,
): Promise<{ result: T; queries: number }> {
  const client = pg.Client.prototype;
  // oxlint-disable-next-line typescript/unbound-method -- called with the client it was called on
  const original = client.query;
  let queries = 0;
  client.query = function (...args) {
    queries += 1;
    return original.apply(this, args);
  };
  try {
    return { result: await work(), queries };
  } finally {
    client.query = original;
  }
}
