// Counts what a contender sends to D1, at the Worker's binding, where every contender's queries pass.
import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";

export interface Sent {
  queries: number;
  roundTrips: number;
  /** Each query that only reads, to send again. */
  reads: D1PreparedStatement[];
}

const sending = new Set<string | symbol>(["all", "run", "raw", "first"]);

/** `db`, adding what's sent through it to `sent`. */
export function counted(db: D1Database, sent: Sent): D1Database {
  /** Each counted statement's own, which `batch()` needs. */
  const originals = new WeakMap<object, D1PreparedStatement>();
  const reading = new WeakSet<D1PreparedStatement>();
  const count = (statements: readonly D1PreparedStatement[]) => {
    sent.queries += statements.length;
    sent.roundTrips += 1;
    sent.reads.push(...statements.filter((each) => reading.has(each)));
  };

  const countedStatement = (
    statement: D1PreparedStatement,
    isRead: boolean,
  ): D1PreparedStatement => {
    if (isRead) reading.add(statement);
    const proxy = new Proxy(statement, {
      get(target, name) {
        if (name === "bind") {
          return (...values: unknown[]) => countedStatement(target.bind(...values), isRead);
        }
        const member = Reflect.get(target, name) as unknown;
        if (typeof member !== "function") return member;
        return (...args: unknown[]) => {
          if (sending.has(name)) count([target]);
          return Reflect.apply(member, target, args) as unknown;
        };
      },
    });
    originals.set(proxy, statement);
    return proxy;
  };

  return new Proxy(db, {
    get(target, name) {
      if (name === "prepare") {
        return (sql: string) =>
          countedStatement(target.prepare(sql), /^\s*(?:select|with)\b/i.test(sql));
      }
      if (name === "batch") {
        return (statements: D1PreparedStatement[]) => {
          const own = statements.map((each) => originals.get(each) ?? each);
          count(own);
          return target.batch(own);
        };
      }
      // Its queries would go uncounted, and a check would pass that shouldn't.
      if (name === "exec" || name === "withSession") {
        throw new Error(`The benchmarks don't count D1's ${name}()`);
      }
      const member = Reflect.get(target, name) as unknown;
      return typeof member === "function" ? (member.bind(target) as unknown) : member;
    },
  });
}
