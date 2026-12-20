// A Worker on the built package's /mysql entry, for tests/workerd/mysql.test.ts: Wrangler bundles it against the packed tarball, and the test runs it in workerd with a Hyperdrive binding that reaches a MySQL server through Miniflare's local Hyperdrive.
import { batch, Model, RecordNotUnique, withDatabase } from "@forestfuture/arbor";
import { connect, mysql } from "@forestfuture/arbor/mysql";
import { createPool } from "mysql2/promise";

type HyperdriveBinding = Parameters<typeof connect>[0];

interface Env {
  HYPERDRIVE: HyperdriveBinding;
  /** The same database, as a user whose password the server hasn't cached. */
  UNCACHED_USER_HYPERDRIVE: HyperdriveBinding;
}

abstract class ApplicationRecord extends Model {
  static override schema = { adapter: mysql({ binding: "HYPERDRIVE" }), tables: {} };
}

class Product extends ApplicationRecord.define({
  id: { type: "integer", null: false },
  title: { type: "string", null: false },
}) {
  static override table = "products";
}

/**
 * Whether `run` failed with RecordNotUnique: a unique key's failure, as the library reads it. The
 * Bun apps share theirs in ../../bun/refusals.ts, but a test copies only its own fixture folder.
 */
async function isRefusedAsNotUnique(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return false;
  } catch (error) {
    return error instanceof RecordNotUnique;
  }
}

/**
 * The app's own Pool on the binding's connection string, which opts in to fetching the server's
 * RSA public key. Local Hyperdrive reaches MySQL without TLS, and from 3.26 mysql2 fetches the key
 * a full `caching_sha2_password` login needs only when told to. Rows are read without code made
 * from strings, which workerd refuses.
 */
function optedInPool(env: Env) {
  return createPool({
    uri: env.HYPERDRIVE.connectionString,
    disableEval: true,
    allowPublicKeyRetrieval: true,
  });
}

/** What a request's database, the binding's own database, and two batches did. */
async function smoke(env: Env) {
  // The request's database, on the app's opted-in Pool: its listener hears the Models' queries
  // only if they found it in withDatabase's scope, by the binding it was built from.
  let heard = 0;
  const pool = optedInPool(env);
  const db = connect(pool, { onQuery: () => (heard += 1) });
  const readBack = await withDatabase(db, async () => {
    const desk = await Product.create({ title: "Desk" });
    return (await Product.find(desk.id)).title;
  }).finally(() => pool.end());

  // The Model's binding, read from cloudflare:workers: no database given. The Pool's login has
  // cached the user's password on the server, so the binding's own connections log in without
  // the RSA key.
  const lamp = await Product.create({ title: "Lamp" });
  const found = (await Product.find(lamp.id)).title;

  // The second insert breaks the unique key, so the first isn't written either.
  const batchRefused = await isRefusedAsNotUnique(() =>
    batch((b) => [b.insert(Product, { title: "Shelf" }), b.insert(Product, { title: "Lamp" })]),
  );
  return {
    found,
    readBack,
    heard,
    batchRefused,
    titles: (await Product.order({ id: "asc" }).toArray()).map((product) => product.title),
  };
}

/**
 * What a first login fails with on a binding's own connection, with no opt-in: its error's name,
 * code and message, as they reach the app.
 */
async function withoutOptIn(env: Env) {
  try {
    await connect(env.UNCACHED_USER_HYPERDRIVE).model(Product).count();
    return { connected: true };
  } catch (error) {
    const { name, code, message } = error as Error & { code?: unknown };
    return { name, code, message };
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const { pathname } = new URL(request.url);
      return Response.json(await (pathname === "/without-opt-in" ? withoutOptIn(env) : smoke(env)));
    } catch (error) {
      return Response.json({ error: String(error) }, { status: 500 });
    }
  },
};
