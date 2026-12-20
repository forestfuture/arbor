// The built package's /mysql entry in workerd (#699): its packed tarball, imported by name in a Worker that Wrangler bundles as an app's is, run by Miniflare with a Hyperdrive binding that reaches the MySQL server MYSQL_URL names through Miniflare's local Hyperdrive, as `wrangler dev` runs a binding's `localConnectionString`. Needs `vp run build` first; left out without MYSQL_URL.
import type { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { startMiniflare } from "../support/miniflare.ts";
import {
  openMysqlDatabase,
  userWithPassword,
  type MysqlDatabase,
  type MysqlUser,
} from "../support/mysql.ts";
import { installPacked } from "../support/packed.ts";
import { scratchDirs } from "../support/scratch.ts";
import { bundleWorker, workerCompatibility } from "../support/wrangler.ts";

const fixture = new URL("../fixtures/workerd/mysql/", import.meta.url).pathname;
const scratch = scratchDirs();

describe.skipIf((process.env["MYSQL_URL"] ?? "") === "")(
  "the built /mysql entry in workerd",
  () => {
    let database: MysqlDatabase;
    // Hyperdrive requires a password: CI's server, like a developer's, may have a root with none.
    let user: MysqlUser;
    let uncachedUser: MysqlUser;
    let mf: Miniflare;
    let body: Record<string, unknown>;
    let withoutOptIn: Record<string, unknown>;

    beforeAll(async () => {
      database = await openMysqlDatabase(
        [new URL("../fixtures/mysql/products.sql", import.meta.url)],
        "MYSQL_URL",
      );
      user = await userWithPassword(database);
      uncachedUser = await userWithPassword(database);
      mf = startMiniflare({
        main: bundleWorker(
          installPacked(scratch, "built-package-mysql-", ["mysql2"]),
          fixture,
          "built-package-mysql",
        ),
        compatibilityDate: workerCompatibility.date,
        compatibilityFlags: workerCompatibility.flags,
        // UNCACHED_USER_HYPERDRIVE's user hasn't logged in, so the server hasn't cached its password.
        hyperdrives: { HYPERDRIVE: user.url, UNCACHED_USER_HYPERDRIVE: uncachedUser.url },
      });
      const response = await mf.dispatchFetch("http://localhost/");
      body = (await response.json()) as Record<string, unknown>;
      const refused = await mf.dispatchFetch("http://localhost/without-opt-in");
      withoutOptIn = (await refused.json()) as Record<string, unknown>;
    }, 120_000);
    afterAll(async () => {
      await mf?.dispose();
      await user?.drop();
      await uncachedUser?.drop();
      await database?.dispose();
    });

    test("answers without an error", () => {
      expect(body["error"]).toBeUndefined();
    });

    test("a Model's static query uses its Hyperdrive binding from cloudflare:workers", () => {
      expect(body["found"]).toBe("Lamp");
    });

    test("withDatabase's database, on the app's own Pool, serves the Models' write and its read back", () => {
      expect(body["readBack"]).toBe("Desk");
      expect(body["heard"]).toBeGreaterThan(0);
    });

    test("a batch that breaks a unique key writes none of its rows", () => {
      expect(body["batchRefused"]).toBe(true);
      expect(body["titles"]).toEqual(["Desk", "Lamp"]);
    });

    test("without the opt-in, a first login on the binding fails with mysql2's own error", () => {
      expect(withoutOptIn).toEqual({
        name: "Error",
        code: "PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED",
        message: expect.stringMatching(
          /^Server requested authentication using caching_sha2_password, which needs the server's RSA public key\./,
        ),
      });
    });
  },
);
