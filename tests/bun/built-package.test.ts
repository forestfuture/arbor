// The built package under Bun (#695): its packed tarball, imported by name in an app that Bun runs on a SQLite file through /sqlite's node:sqlite driver. Needs `vp run build` first, and the Bun that tools/bun pins.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, test } from "vite-plus/test";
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

describe("the built package under Bun", () => {
  let body: Record<string, unknown>;

  beforeAll(() => {
    const app = installPacked(scratch, "bun-package-");
    cpSync(fixture, app, { recursive: true });
    const output = execFileSync(pinnedBun(), ["app.ts"], {
      cwd: app,
      env: { ...process.env, DATABASE_URL: join(app, "app.sqlite3") },
      encoding: "utf8",
    });
    body = JSON.parse(output) as Record<string, unknown>;
  }, 120_000);

  test("runs under the pinned Bun, without an error", () => {
    expect(body["error"]).toBeUndefined();
    expect(body["bun"]).toBe(execFileSync(pinnedBun(), ["--version"], { encoding: "utf8" }).trim());
  });

  test("a Model created from its binding's file is found again", () => {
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
