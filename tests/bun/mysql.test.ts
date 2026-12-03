// The built package's /mysql entry under Bun (#699): its packed tarball, imported by name in an app that Bun runs on the MySQL server MYSQL_URL names, through mysql2. Needs `vp run build` first, and the Bun that tools/bun pins; left out without MYSQL_URL.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { openMysqlDatabase, type MysqlDatabase } from "../support/mysql.ts";
import { installPacked } from "../support/packed.ts";
import { scratchDirs } from "../support/scratch.ts";

const fixture = new URL("../fixtures/bun/", import.meta.url).pathname;
const bun = new URL("../../tools/bun/node_modules/.bin/bun", import.meta.url).pathname;
const scratch = scratchDirs();

/** The pinned Bun, or an error saying how to install it. */
function pinnedBun(): string {
  if (!existsSync(bun)) {
    throw new Error("The pinned Bun isn't installed: run `pnpm install` in tools/bun first.");
  }
  return bun;
}

describe.skipIf((process.env["MYSQL_URL"] ?? "") === "")("the built /mysql entry under Bun", () => {
  let database: MysqlDatabase;
  let body: Record<string, unknown>;

  beforeAll(async () => {
    database = await openMysqlDatabase(
      [new URL("../fixtures/mysql/products.sql", import.meta.url)],
      "MYSQL_URL",
    );
    const app = installPacked(scratch, "bun-package-mysql-", ["mysql2"]);
    cpSync(fixture, app, { recursive: true });
    // A timeout, so an app that never exits fails here rather than hanging the run.
    const output = execFileSync(pinnedBun(), ["mysql-app.ts"], {
      cwd: app,
      env: { ...process.env, DATABASE_URL: database.url },
      encoding: "utf8",
      timeout: 60_000,
    });
    body = JSON.parse(output) as Record<string, unknown>;
  }, 120_000);
  afterAll(async () => {
    await database?.dispose();
  });

  test("runs under the pinned Bun, without an error, and exits", () => {
    expect(body["error"]).toBeUndefined();
    expect(body["bun"]).toBe(execFileSync(pinnedBun(), ["--version"], { encoding: "utf8" }).trim());
  });

  test("a Model created on its binding's server is found again", () => {
    expect(body["found"]).toBe("Lamp");
  });

  test("a batch writes all of its rows, and one that breaks a unique key writes none", () => {
    expect(body["committed"]).toBe(2);
    expect(body["batchRefused"]).toBe(true);
    expect(body["titles"]).toEqual(["Lamp", "Desk", "Chair"]);
  });

  test("a create that breaks a unique key throws RecordNotUnique", () => {
    expect(body["createRefused"]).toBe(true);
  });
});
