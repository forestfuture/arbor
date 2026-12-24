// Counts what a contender sends to D1, at the Worker's binding, where every contender's queries pass.
import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";

export interface Sent {
  queries: number;
  roundTrips: number;
}

const sending = new Set<string | symbol>(["all", "run", "raw", "first"]);

/** `db`, adding what's sent through it to `sent`. */
export function counted(db: D1Database, sent: Sent): D1Database {
  /** Each counted statement's own, which `batch()` needs. */
  const originals = new WeakMap<object, D1PreparedStatement>();
  const count = (queries: number) => {
    sent.queries += queries;
    sent.roundTrips += 1;
  };

  const countedStatement = (statement: D1PreparedStatement): D1PreparedStatement => {
    const proxy = new Proxy(statement, {
      get(target, name) {
        if (name === "bind") {
          return (...values: unknown[]) => countedStatement(target.bind(...values));
        }
        const member = Reflect.get(target, name) as unknown;
        if (typeof member !== "function") return member;
        return (...args: unknown[]) => {
          if (sending.has(name)) count(1);
          return Reflect.apply(member, target, args) as unknown;
        };
      },
    });
    originals.set(proxy, statement);
    return proxy;
  };

  return new Proxy(db, {
    get(target, name) {
      if (name === "prepare") return (sql: string) => countedStatement(target.prepare(sql));
      if (name === "batch") {
        return (statements: D1PreparedStatement[]) => {
          count(statements.length);
          return target.batch(statements.map((each) => originals.get(each) ?? each));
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
