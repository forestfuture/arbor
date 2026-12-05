// A Worker whose requests read with Model statics and no withDatabase, for tests/workerd/concurrent-reads.test.ts: each request's reads started together go to D1 in one batch, never with another request's (#219).
import { Product, Review } from "./models";

/** The part of a D1 statement this Worker wraps. */
interface Statement {
  bind(...values: unknown[]): Statement;
  all(): Promise<unknown>;
}

/** The part of the D1 binding this Worker wraps. */
interface Binding {
  batch(statements: Statement[]): Promise<unknown>;
  prepare(sql: string): Statement;
}

interface Env {
  DB: Binding;
}

/** Each round trip the DB binding has made, in order: `"batch of 2"`, or `"alone"` for one statement. */
const roundTrips: string[] = [];

/** The bindings already recorded: env is one object for every request. */
const recorded = new WeakSet<Binding>();

/** Records each round trip `binding` makes, the binding Models read from cloudflare:workers. */
function record(binding: Binding): void {
  if (recorded.has(binding)) return;
  recorded.add(binding);
  const batch = binding.batch.bind(binding);
  binding.batch = (statements) => {
    roundTrips.push(`batch of ${statements.length}`);
    return batch(statements);
  };
  const prepare = binding.prepare.bind(binding);
  binding.prepare = (sql) => recordAlone(prepare(sql));
}

/** `statement`, recording a round trip when it's sent by itself, once bound. */
function recordAlone(statement: Statement): Statement {
  const bind = statement.bind.bind(statement);
  statement.bind = (...values) => {
    const bound = bind(...values);
    const all = bound.all.bind(bound);
    bound.all = () => {
      roundTrips.push("alone");
      return all();
    };
    return bound;
  };
  return statement;
}

/** One request's reads: its product and its review count, started together. */
async function reads(id: number) {
  const [product, reviews] = await Promise.all([
    Product.find(id),
    Review.where({ productId: id }).count(),
  ]);
  return { title: product.title, reviews };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    record(env.DB);
    const url = new URL(request.url);
    try {
      if (url.pathname === "/round-trips") return Response.json(roundTrips);
      return Response.json(await reads(Number(url.searchParams.get("id"))));
    } catch (error) {
      return Response.json({ error: String(error) }, { status: 500 });
    }
  },
};
