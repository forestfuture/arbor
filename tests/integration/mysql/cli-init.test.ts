import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { runInit } from "../../../packages/arbor/cli/init/command.ts";
import { parseJsonc } from "../../../packages/arbor/cli/project/config-file.ts";
import { libraryPaths } from "../../support/library-paths.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();

/** A project outside the repo, named `shop`: its files by path. */
function project(files: Record<string, string> = {}): string {
  const cwd = join(scratch("mysql-init-", true), "shop");
  const all = {
    "tsconfig.json": JSON.stringify({ compilerOptions: { paths: libraryPaths } }),
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  return cwd;
}

/** A Wrangler config with these Hyperdrive bindings. */
const wrangler = (...hyperdrive: object[]) => ({
  "wrangler.jsonc": JSON.stringify({ hyperdrive }),
});

/** Runs `init` with these options: its exit code, and what it printed. */
async function init(cwd: string, options: { adapter?: string } = {}) {
  const lines: string[] = [];
  const code = await runInit({ cwd, ...options }, (line) => lines.push(line));
  return { code, output: lines.join("\n") };
}

/** The databases of the `arbor.jsonc` it wrote. */
const written = (cwd: string) =>
  (parseJsonc(readFileSync(join(cwd, "arbor.jsonc"), "utf8")) as { databases: unknown }).databases;

const guessNote = (binding: string) =>
  `Note: ${binding}'s url is a guess (mysql://root@localhost:3306/shop_development); set it to your local database`;

// `arbor init` tells a MySQL Hyperdrive binding by its local connection string's scheme (#700).
describe("arbor init, on /mysql", () => {
  test("names a Hyperdrive binding whose local connection string is mysql://, with it as url", async () => {
    const binding = { binding: "HYPERDRIVE", localConnectionString: "mysql://root@localhost/s" };
    const cwd = project(wrangler(binding));

    expect(await init(cwd)).toEqual({
      code: 0,
      output: "Wrote arbor.jsonc (HYPERDRIVE, on mysql)\nNext: npx arbor schema",
    });
    expect(written(cwd)).toEqual({
      HYPERDRIVE: { adapter: "mysql", url: "mysql://root@localhost/s" },
    });
  });

  test("leaves a postgres:// binding to Postgres, so a config with both asks for --adapter", async () => {
    const cwd = project(
      wrangler(
        { binding: "SHOP", localConnectionString: "mysql://root@localhost/shop" },
        { binding: "LOGS", localConnectionString: "postgres://localhost/logs" },
      ),
    );

    expect(await init(cwd)).toEqual({
      code: 1,
      output:
        "This project could use mysql or postgresql; choose one with --adapter, then run init again with the other to add its databases too",
    });
    await init(cwd, { adapter: "mysql" });
    expect(written(cwd)).toEqual({
      SHOP: { adapter: "mysql", url: "mysql://root@localhost/shop" },
    });
  });

  test("--adapter postgresql leaves a mysql:// binding out", async () => {
    const cwd = project(
      wrangler(
        { binding: "SHOP", localConnectionString: "mysql://root@localhost/shop" },
        { binding: "LOGS", localConnectionString: "postgresql://localhost/logs" },
      ),
    );

    await init(cwd, { adapter: "postgresql" });

    expect(written(cwd)).toEqual({
      LOGS: { adapter: "postgresql", url: "postgresql://localhost/logs" },
    });
  });

  test("a binding with no local connection string stays Postgres's, unless --adapter mysql names it", async () => {
    const cwd = project(wrangler({ binding: "HYPERDRIVE" }));

    expect((await init(cwd)).output).toMatch(/^Wrote arbor\.jsonc \(HYPERDRIVE, on postgresql\)/);
    const named = project(wrangler({ binding: "HYPERDRIVE" }));
    expect(await init(named, { adapter: "mysql" })).toEqual({
      code: 0,
      output: [
        "Wrote arbor.jsonc (HYPERDRIVE, on mysql)",
        "Note: HYPERDRIVE has no localConnectionString in wrangler.jsonc, so its url is a guess (mysql://root@localhost:3306/shop_development); set it to your local database",
        "Next: npx arbor schema",
      ].join("\n"),
    });
    expect(written(named)).toEqual({
      HYPERDRIVE: { adapter: "mysql", url: "mysql://root@localhost:3306/shop_development" },
    });
  });

  test("--adapter mysql with nothing to read names DATABASE_URL, on a local database named for the project", async () => {
    const cwd = project();

    expect(await init(cwd, { adapter: "mysql" })).toEqual({
      code: 0,
      output: [
        "Wrote arbor.jsonc (DATABASE_URL, on mysql)",
        guessNote("DATABASE_URL"),
        "Next: npx arbor schema",
      ].join("\n"),
    });
    expect(written(cwd)).toEqual({
      DATABASE_URL: { adapter: "mysql", url: "mysql://root@localhost:3306/shop_development" },
    });
  });

  test("--adapter mysql with only Postgres's bindings names DATABASE_URL", async () => {
    const cwd = project(wrangler({ binding: "LOGS", localConnectionString: "postgres://l/logs" }));

    await init(cwd, { adapter: "mysql" });

    expect(written(cwd)).toEqual({
      DATABASE_URL: { adapter: "mysql", url: "mysql://root@localhost:3306/shop_development" },
    });
  });
});
