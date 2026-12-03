import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { runInit } from "../../../packages/arbor/cli/init/command.ts";
import { parseJsonc } from "../../../packages/arbor/cli/project/config-file.ts";
import { libraryPaths } from "../../support/library-paths.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();

/** A project outside the repo: its files by path, each plugin found through paths. */
function project(files: Record<string, string> = {}): string {
  const cwd = scratch("sqlite-init-", true);
  const paths = libraryPaths;
  const all = { "tsconfig.json": JSON.stringify({ compilerOptions: { paths } }), ...files };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  return cwd;
}

/** Runs `init` with these options: its exit code, and what it printed. */
async function init(cwd: string, options: { adapter?: string } = {}) {
  const lines: string[] = [];
  const code = await runInit({ cwd, ...options }, (line) => lines.push(line));
  return { code, output: lines.join("\n") };
}

/** The `arbor.jsonc` it wrote, read: its databases. */
const databases = (cwd: string) =>
  (parseJsonc(readFileSync(join(cwd, "arbor.jsonc"), "utf8")) as { databases: unknown }).databases;

const gitignore = (cwd: string) => readFileSync(join(cwd, ".gitignore"), "utf8");

const pathNote =
  "Note: DATABASE_URL's path is the default, storage/development.sqlite3; change it to keep the file elsewhere";

// `arbor init --adapter sqlite` writes a /sqlite entry, and keeps its file out of git (#694).
describe("arbor init, on /sqlite", () => {
  test("writes DATABASE_URL with the default path, and ignores the file in a new .gitignore", async () => {
    const cwd = project({ "package.json": JSON.stringify({ dependencies: {} }) });

    expect(await init(cwd, { adapter: "sqlite" })).toEqual({
      code: 0,
      output: [
        "Wrote arbor.jsonc (DATABASE_URL, on sqlite)",
        "Added /storage/*.sqlite3* to .gitignore",
        pathNote,
        "Next: npx arbor schema",
      ].join("\n"),
    });
    expect(databases(cwd)).toEqual({
      DATABASE_URL: { adapter: "sqlite", path: "storage/development.sqlite3" },
    });
    expect(gitignore(cwd)).toBe("/storage/*.sqlite3*\n");
  });

  // The driver is written for a person to see, only when the app has installed it.
  test.each(["dependencies", "devDependencies"])(
    "writes the better-sqlite3 driver when package.json's %s have it",
    async (key) => {
      const cwd = project({
        "package.json": JSON.stringify({ [key]: { "better-sqlite3": "^13" } }),
      });

      const { output } = await init(cwd, { adapter: "sqlite" });

      expect(databases(cwd)).toEqual({
        DATABASE_URL: {
          adapter: "sqlite",
          path: "storage/development.sqlite3",
          driver: "better-sqlite3",
        },
      });
      expect(output).toContain(
        "Note: DATABASE_URL's driver is better-sqlite3, since package.json depends on it; remove it to use node:sqlite",
      );
    },
  );

  test("adds its line to the end of a .gitignore that doesn't ignore the file", async () => {
    const cwd = project({ ".gitignore": "node_modules\n/storage/.keep" });

    await init(cwd, { adapter: "sqlite" });

    expect(gitignore(cwd)).toBe("node_modules\n/storage/.keep\n/storage/*.sqlite3*\n");
  });

  test.each([
    "/storage/*\n!/storage/.keep\n",
    "*.sqlite3\n",
    "storage/\n",
    "/storage/**\n",
    "# Databases\n**/development.sqlite3\n",
  ])("leaves a .gitignore that already ignores the file: %j", async (text) => {
    const cwd = project({ ".gitignore": text });

    const { output } = await init(cwd, { adapter: "sqlite" });

    expect(gitignore(cwd)).toBe(text);
    expect(output).not.toContain(".gitignore");
  });

  test("adds its line when a later one takes the file back out", async () => {
    const cwd = project({ ".gitignore": "*.sqlite3\n!storage/development.sqlite3\n" });

    await init(cwd, { adapter: "sqlite" });

    expect(gitignore(cwd)).toBe("*.sqlite3\n!storage/development.sqlite3\n/storage/*.sqlite3*\n");
  });

  // A project on D1 may install better-sqlite3 for its tests; that alone isn't /sqlite.
  test("writes nothing for /sqlite unless --adapter names it", async () => {
    const cwd = project({
      "package.json": JSON.stringify({ devDependencies: { "better-sqlite3": "^13" } }),
    });

    expect(await init(cwd)).toEqual({
      code: 1,
      output:
        "Nothing here says which database the project uses; choose d1, mysql, postgresql or sqlite with --adapter",
    });
    expect(existsSync(join(cwd, "arbor.jsonc"))).toBe(false);
  });

  test("adds DATABASE_URL to an arbor.jsonc on another adapter, and ignores its file", async () => {
    const cwd = project({
      "arbor.jsonc": JSON.stringify({ databases: { DB: { adapter: "d1" } } }),
      "wrangler.jsonc": JSON.stringify({ d1_databases: [{ binding: "DB" }] }),
    });

    expect(await init(cwd, { adapter: "sqlite" })).toEqual({
      code: 0,
      output: [
        "Added DATABASE_URL to arbor.jsonc (on sqlite)",
        "Added /storage/*.sqlite3* to .gitignore",
        pathNote,
      ].join("\n"),
    });
    expect(databases(cwd)).toEqual({
      DB: { adapter: "d1" },
      DATABASE_URL: { adapter: "sqlite", path: "storage/development.sqlite3" },
    });
  });

  test("leaves .gitignore alone when the file already names DATABASE_URL", async () => {
    const cwd = project({
      "arbor.jsonc": JSON.stringify({
        databases: { DATABASE_URL: { adapter: "postgresql", url: "postgres://localhost/shop" } },
      }),
    });

    const { output } = await init(cwd, { adapter: "sqlite" });

    expect(output).toBe("arbor.jsonc names every database init finds; it wrote nothing");
    expect(existsSync(join(cwd, ".gitignore"))).toBe(false);
  });
});
