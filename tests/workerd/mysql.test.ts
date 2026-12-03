// The built package's /mysql entry in workerd (#699): its packed tarball, imported by name in a Worker that Wrangler bundles as an app's is, run by Miniflare with a Hyperdrive binding that reaches the MySQL server MYSQL_URL names through Miniflare's local Hyperdrive, as `wrangler dev` runs a binding's `localConnectionString`. Needs `vp run build` first; left out without MYSQL_URL.
import { randomUUID } from "node:crypto";
import { cpSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { startMiniflare } from "../support/miniflare.ts";
import { openMysqlDatabase, type MysqlDatabase } from "../support/mysql.ts";
import { installPacked } from "../support/packed.ts";
import { scratchDirs } from "../support/scratch.ts";
import { runWrangler } from "../support/wrangler.ts";

const fixture = new URL("../fixtures/workerd/mysql/", import.meta.url).pathname;
const scratch = scratchDirs();

/** The Worker's compatibility settings: mysql2 needs Node's APIs, as Hyperdrive's docs say. */
const compatibility = { date: "2026-01-01", flags: ["nodejs_compat"] };

/** The app's Worker, bundled by Wrangler's own build as a deploy is, without uploading it. */
function bundle(app: string): string {
  cpSync(fixture, app, { recursive: true });
  const config = {
    name: "built-package-mysql",
    main: "worker.ts",
    compatibility_date: compatibility.date,
    compatibility_flags: compatibility.flags,
  };
  writeFileSync(join(app, "wrangler.jsonc"), JSON.stringify(config));
  runWrangler(app, ["deploy", "--dry-run", "--outdir", join(app, "bundle")]);
  return join(app, "bundle/worker.js");
}

/**
 * A connection string to `database` as a user of its own with a password, which Hyperdrive
 * requires: CI's server, like a developer's, may have a root with none. Dropped by `drop`.
 */
async function userWithPassword(database: MysqlDatabase) {
  const name = `arbor_${randomUUID().slice(0, 8)}`;
  const password = randomUUID();
  const schema = new URL(database.url).pathname.slice(1);
  await database.pool.query("CREATE USER ?@'%' IDENTIFIED BY ?", [name, password]);
  await database.pool.query(`GRANT ALL ON \`${schema}\`.* TO ?@'%'`, [name]);
  const url = new URL(database.url);
  url.username = name;
  url.password = password;
  return { url: url.href, drop: () => database.pool.query("DROP USER ?@'%'", [name]) };
}

describe.skipIf((process.env["MYSQL_URL"] ?? "") === "")(
  "the built /mysql entry in workerd",
  () => {
    let database: MysqlDatabase;
    let user: Awaited<ReturnType<typeof userWithPassword>>;
    let mf: Miniflare;
    let body: Record<string, unknown>;

    beforeAll(async () => {
      database = await openMysqlDatabase(
        [new URL("../fixtures/mysql/products.sql", import.meta.url)],
        "MYSQL_URL",
      );
      user = await userWithPassword(database);
      mf = startMiniflare({
        main: bundle(installPacked(scratch, "built-package-mysql-", ["mysql2"])),
        compatibilityDate: compatibility.date,
        compatibilityFlags: compatibility.flags,
        hyperdrives: { HYPERDRIVE: user.url },
      });
      const response = await mf.dispatchFetch("http://localhost/");
      body = (await response.json()) as Record<string, unknown>;
    }, 120_000);
    afterAll(async () => {
      await mf?.dispose();
      await user?.drop();
      await database?.dispose();
    });

    test("answers without an error", () => {
      expect(body["error"]).toBeUndefined();
    });

    test("a Model's static query uses its Hyperdrive binding from cloudflare:workers", () => {
      expect(body["found"]).toBe("Lamp");
    });

    test("withDatabase's database, from the binding, serves the Models' write and its read back", () => {
      expect(body["readBack"]).toBe("Desk");
      expect(body["heard"]).toBeGreaterThan(0);
    });

    test("a batch that breaks a unique key writes none of its rows", () => {
      expect(body["batchRefused"]).toBe(true);
      expect(body["titles"]).toEqual(["Lamp", "Desk"]);
    });
  },
);
