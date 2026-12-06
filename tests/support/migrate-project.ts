// Throwaway Worker projects for the migrate command's tests, and the command run on them as from a pipe or a terminal.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { runMigrate } from "../../packages/arbor/cli/migrate/command.ts";
import { d1Config } from "./d1-config.ts";
import { scratchDirs } from "./scratch.ts";

/**
 * Makes Worker projects in the repo (they find this repo's wrangler), each with one migration and
 * these settings in its database's Wrangler entry, removed when the test file finishes. Call once
 * at the top of the file.
 */
export function migrateProjects(): (entry?: Record<string, unknown>) => string {
  const scratch = scratchDirs();
  return (entry = {}) => {
    const cwd = scratch("migrate-");
    const database = { binding: "DB", database_name: "shop", database_id: "local-shop", ...entry };
    writeFileSync(join(cwd, "wrangler.jsonc"), JSON.stringify({ d1_databases: [database] }));
    writeFileSync(join(cwd, "arbor.jsonc"), d1Config("DB"));
    mkdirSync(join(cwd, "migrations"));
    writeFileSync(
      join(cwd, "migrations/0001_create_users.sql"),
      "CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL);\n",
    );
    return cwd;
  };
}

/** Runs `migrate` with these options, as from a pipe unless `terminal`; its code and its output. */
export async function migrated(cwd: string, options: object = {}, typed?: string) {
  const input = new PassThrough();
  const output = new PassThrough();
  let printed = "";
  output.on("data", (chunk: Buffer) => (printed += chunk.toString()));
  const lines: string[] = [];
  const io = { input, output, terminal: typed !== undefined };
  const running = runMigrate({ cwd, ...options }, (line) => lines.push(line), io);
  if (typed !== undefined) input.write(`${typed}\n`);
  const code = await running;
  return { code, printed, lines };
}
