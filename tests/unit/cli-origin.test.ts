import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import {
  migrationTool,
  toolsWithFiles,
  type Tool,
} from "../../packages/arbor/cli/project/tools.ts";
import type { Migration } from "../../packages/arbor/cli/project/migrations.ts";

/** A throwaway project folder with these files. */
function projectWith(...files: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "arbor-origin-"));
  for (const file of files) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), "");
  }
  return dir;
}

/** The tool recognised for a project folder and its migrations, as `arbor schema` reads them. */
function recognised(dir: string, migrations: readonly Migration[]): Tool | undefined {
  return migrationTool(toolsWithFiles(dir), migrations);
}

const plain = [{ name: "0001_init.sql", sql: "CREATE TABLE users (id TEXT PRIMARY KEY);" }];

describe("recognising another tool's migrations", () => {
  test("Drizzle, by its config file or the statement breakpoints it writes", () => {
    expect(recognised(projectWith("drizzle.config.ts"), plain)).toBe("Drizzle");
    expect(
      recognised(projectWith(), [
        {
          name: "0000_init.sql",
          sql: "CREATE TABLE a (id INTEGER PRIMARY KEY);\n--> statement-breakpoint\nCREATE TABLE b (id INTEGER PRIMARY KEY);",
        },
      ]),
    ).toBe("Drizzle");
  });

  test("Prisma, by its schema or config file, or the step comments it writes", () => {
    expect(recognised(projectWith("prisma/schema.prisma"), plain)).toBe("Prisma");
    expect(recognised(projectWith("prisma.config.ts"), plain)).toBe("Prisma");
    expect(
      recognised(projectWith(), [
        {
          name: "0001_init.sql",
          sql: '-- CreateTable\nCREATE TABLE "User" ("id" TEXT NOT NULL PRIMARY KEY);',
        },
      ]),
    ).toBe("Prisma");
  });

  test("a config with any of Drizzle's extensions, or Prisma's schema at the root, counts", () => {
    expect(recognised(projectWith("drizzle.config.mts"), plain)).toBe("Drizzle");
    expect(recognised(projectWith("drizzle.config.cts"), plain)).toBe("Drizzle");
    expect(recognised(projectWith("schema.prisma"), plain)).toBe("Prisma");
  });

  test("in a monorepo, a config above the project counts, up to the repository's root", () => {
    const repo = projectWith(".git/HEAD", "drizzle.config.ts", "apps/api/wrangler.jsonc");
    const outside = projectWith("drizzle.config.ts", "apps/api/wrangler.jsonc");

    expect(recognised(join(repo, "apps/api"), plain)).toBe("Drizzle");
    expect(recognised(join(outside, "apps/api"), plain)).toBeUndefined();
  });

  test("Wrangler's own migrations aren't another tool's", () => {
    expect(recognised(projectWith("wrangler.jsonc"), plain)).toBeUndefined();
  });
});
