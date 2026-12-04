// `npx auth generate` on Arbor (#749): the /better-auth adapter's `createSchema`, called as Better Auth's command calls it, writing a migration of what a project's migrated local D1 lacks.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { BetterAuthOptions } from "better-auth";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import type { Model } from "@forestfuture/arbor";
import { arborAdapter } from "@forestfuture/arbor/better-auth";
import { d1Config } from "../../support/d1-config.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();
afterEach(() => vi.restoreAllMocks());

/** A project with these files, in a throwaway folder. */
function project(files: Record<string, string>): string {
  const cwd = scratch("better-auth-generate-");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  return cwd;
}

/** What `createSchema` gives for `options`, run in `cwd` as `npx auth generate` runs it there. */
async function generate(
  cwd: string,
  options: BetterAuthOptions = {},
  { models = {}, file }: { models?: Record<string, typeof Model>; file?: string } = {},
) {
  vi.spyOn(process, "cwd").mockReturnValue(cwd);
  return arborAdapter({ models })(options).createSchema!(options, file);
}

describe("createSchema's refusals", () => {
  test("without arbor.jsonc, it refuses as arbor does", async () => {
    const cwd = project({ "package.json": "{}" });

    await expect(generate(cwd)).rejects.toThrow(
      "No arbor.jsonc here, which names the project's databases and their adapter: run `npx arbor init` to write one",
    );
  });

  test("with an adapter arbor can't load, it refuses as arbor does", async () => {
    const cwd = project({
      "arbor.jsonc": JSON.stringify({ databases: { DB: { adapter: "oracle" } } }),
    });

    await expect(generate(cwd)).rejects.toThrow('databases.DB has the adapter "oracle"');
  });

  test("with a database arbor.jsonc names, it reads that project", async () => {
    const cwd = project({
      "arbor.jsonc": d1Config("DB"),
      "wrangler.jsonc": JSON.stringify({ d1_databases: [{ binding: "DB" }] }),
    });

    await expect(generate(cwd)).rejects.toThrow("No migrations folder at migrations/");
  });
});
