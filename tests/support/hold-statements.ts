// Holding a statement open until released, to land a read or write in a chosen order, on any adapter.
import type { AnyDatabase } from "../../packages/arbor/src/database.ts";
import type { Driver } from "../../packages/arbor/src/driver.ts";
import type { Harness } from "./harness.ts";

/**
 * Whether a statement reads `table`: what to hold to land a read after something else. Names
 * are matched double-quoted, as `holdStatements` shows a statement whose database backticks them.
 */
export const reads = (table: string) => (sql: string) =>
  sql.startsWith("SELECT") && sql.includes(`"${table}"`);

/** A held statement waits for `release()` before it reaches the database, or after it has answered. */
type Hold = "beforeRunning" | "afterRunning";

/**
 * A Database that, once armed, holds the first statement sent on its own whose SQL `matches`
 * (its names double-quoted, whatever its database quotes them with) until released: ordered, not
 * timed, so whatever runs meanwhile always lands first, its own reads included. A write that a
 * database sends in a transaction of its own, to read back its rows, is sent on its own too.
 * `held` resolves when it's held.
 */
export function holdStatements(
  harness: Harness,
  matches: (sql: string) => boolean,
  hold: Hold,
): { db: AnyDatabase; arm: () => void; held: Promise<void>; release: () => void } {
  let armed = false;
  let isHeld!: () => void;
  let release!: () => void;
  const held = new Promise<void>((resolve) => (isHeld = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));
  const isMatch = (sql: string) => armed && matches(sql.replaceAll("`", '"'));
  async function holding<T>(send: () => Promise<T>): Promise<T> {
    armed = false;
    const result = hold === "afterRunning" ? await send() : undefined;
    isHeld();
    await released;
    return result ?? send();
  }
  const holdingDriver = (driver: Driver): Driver => ({
    read: (statements) => driver.read(statements),
    write: (statements) =>
      statements.length === 1 && isMatch(statements[0]!.sql)
        ? holding(() => driver.write(statements))
        : driver.write(statements),
    recover: (error) => driver.recover(error),
    send: (statement) =>
      isMatch(statement.sql) ? holding(() => driver.send(statement)) : driver.send(statement),
  });
  return {
    db: harness.connect({ driver: holdingDriver }),
    arm: () => (armed = true),
    held,
    release,
  };
}
