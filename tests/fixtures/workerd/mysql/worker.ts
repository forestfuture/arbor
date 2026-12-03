// A Worker on the built package's /mysql entry, for tests/workerd/mysql.test.ts: Wrangler bundles it against the packed tarball, and the test runs it in workerd with a Hyperdrive binding that reaches a MySQL server through Miniflare's local Hyperdrive.
import { batch, Model, RecordNotUnique, withDatabase } from "@forestfuture/arbor";
import { connect, mysql } from "@forestfuture/arbor/mysql";

interface Env {
  HYPERDRIVE: Parameters<typeof connect>[0];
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

/** What the binding's own database, a request's database, and two batches did. */
async function smoke(env: Env) {
  // The Model's binding, read from cloudflare:workers: no database given.
  const lamp = await Product.create({ title: "Lamp" });
  const found = (await Product.find(lamp.id)).title;

  // The request's database, from the same binding: its listener hears the Models' queries only
  // if they found it in withDatabase's scope.
  let heard = 0;
  const db = connect(env.HYPERDRIVE, { onQuery: () => (heard += 1) });
  const readBack = await withDatabase(db, async () => {
    const desk = await Product.create({ title: "Desk" });
    return (await Product.find(desk.id)).title;
  });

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

export default {
  async fetch(_request: Request, env: Env): Promise<Response> {
    try {
      return Response.json(await smoke(env));
    } catch (error) {
      return Response.json({ error: String(error) }, { status: 500 });
    }
  },
};
