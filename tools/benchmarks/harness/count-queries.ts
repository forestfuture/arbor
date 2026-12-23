// Counts the queries a contender sends, at `pg`'s client, where every contender's queries pass.
import { createRequire } from "node:module";

interface Client {
  query(this: Client, ...args: unknown[]): unknown;
}

/**
 * Runs `work` and counts the queries sent meanwhile on any client of the `pg` that `contender`, its
 * module's URL, loads. Puts `pg` back as it was after, so no timing includes the counting.
 */
export async function countQueries<T>(
  contender: string,
  work: () => Promise<T>,
): Promise<{ result: T; queries: number }> {
  const { Client } = createRequire(contender)("pg") as { Client: { prototype: Client } };
  // oxlint-disable-next-line typescript/unbound-method -- called with the client it was called on
  const original = Client.prototype.query;
  let queries = 0;
  Client.prototype.query = function (...args) {
    queries += 1;
    return original.apply(this, args);
  };
  try {
    return { result: await work(), queries };
  } finally {
    Client.prototype.query = original;
  }
}
