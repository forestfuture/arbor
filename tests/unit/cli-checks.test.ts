import { describe, expect, test } from "vite-plus/test";
import { checkedNames } from "../../packages/arbor/cli/adapters/d1/checks.ts";

describe("the names a CHECK restricts a SQLite column to", () => {
  test("an unclosed name in a comment or a string doesn't slow reading CHECKs (#64)", () => {
    const comment = "CHECK ([".repeat(16_000);
    const started = performance.now();

    checkedNames(`CREATE TABLE posts (id INTEGER PRIMARY KEY, a TEXT -- ${comment}\n)`);
    checkedNames(`CREATE TABLE posts (id INTEGER PRIMARY KEY, a TEXT DEFAULT '${comment}')`);

    expect(performance.now() - started).toBeLessThan(1000);
  });
});
