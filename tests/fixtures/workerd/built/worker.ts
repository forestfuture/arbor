// A Worker on the built package, imported by its name as an app's is, for tests/workerd/built-package.test.ts: Wrangler bundles it against the packed tarball and the test runs it in workerd.
import { Model, withDatabase } from "@forestfuture/arbor";
import { connect } from "@forestfuture/arbor/d1";
import { Product, Review } from "./models";

/** Encrypted under ARBOR_ENCRYPTION_KEY, which it reads from cloudflare:workers itself. */
class Contact extends Model.define({
  id: { type: "integer", null: false },
  email: { type: "string", encrypted: { deterministic: true } },
  ssn: { type: "string", encrypted: true },
}) {
  static override table = "contacts";
}

interface Env {
  DB: Parameters<typeof connect>[0];
}

/** What the Workers-only paths and a preload did, for the test to assert on. */
async function smoke(env: Env) {
  // The Model's binding, read from cloudflare:workers: no database given.
  const product = await Product.find(1);

  // The request's database, which withDatabase keeps in AsyncLocalStorage: its listener hears
  // the Models' queries only if they found it there.
  let heard = 0;
  const db = connect(env.DB, { onQuery: () => (heard += 1) });
  const readBack = await withDatabase(db, async () => {
    const review = await Review.create({ productId: product.id, body: "Sturdy" });
    return (await Review.find(review.id)).body;
  });

  await db.model(Contact).create({ email: "jane@example.com", ssn: "123-45-6789" });
  const contact = await db.model(Contact).findByOrThrow({ email: "jane@example.com" });
  const stored = await env.DB.prepare("SELECT email, ssn FROM contacts").all();

  const [loaded] = await Product.where({ id: product.id }).includes("reviews").toArray();
  return {
    found: product.title,
    readBack,
    heard,
    reviews: loaded!.loaded("reviews").map((review) => review.body),
    className: Product.name,
    ssn: contact.ssn,
    storedContact: JSON.stringify(stored.results),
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
