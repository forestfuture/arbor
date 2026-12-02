import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import { pgDriver } from "../../packages/arbor/cli/adapters/postgresql/drivers.ts";

/** Node's error for a package that isn't installed: `require`'s, or `import`'s. */
const missing = (name: string, code = "MODULE_NOT_FOUND") =>
  Object.assign(new Error(`Cannot find module '${name}' imported from /app/x.mjs`), { code });

// pg is the app's, an optional peer dependency: the command says what to install (#301).
describe("the PostgreSQL adapter's driver", () => {
  test("pg is the one installed beside the library", () => {
    const pg = pgDriver();

    expect(typeof pg === "string" ? pg : typeof pg.Pool).toBe("function");
  });

  test("without pg, says to install it", () => {
    expect(
      pgDriver(() => {
        throw missing("pg");
      }),
    ).toBe("The PostgreSQL adapter needs pg, which isn't installed here: run `npm install pg`");
  });

  test("a pg that fails for another reason, such as a package it needs, throws that", () => {
    const broken = () => {
      throw missing("pg-pool");
    };

    expect(() => pgDriver(broken)).toThrow("Cannot find module 'pg-pool'");
  });

  // The command loads the plugin for every PostgreSQL project, so the plugin loads without it.
  test("only drivers.ts loads it: the plugin's other modules import its types alone", () => {
    const folder = new URL("../../packages/arbor/cli/adapters/postgresql/", import.meta.url);
    const loading = readdirSync(folder)
      .filter((file) => file.endsWith(".ts") && file !== "drivers.ts")
      .filter((file) =>
        /^import (?!type )[^;]*from "pg";/m.test(readFileSync(new URL(file, folder), "utf8")),
      );

    expect(loading).toEqual([]);
  });
});
