import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vite-plus/test";

const root = join(import.meta.dirname, "../..");
const command = join(root, "packages/arbor/cli");

/** A database, its tools, or an adapter's package, named anywhere in the code or its comments. */
const databaseName = /\b(d1|wrangler|sqlite|postgres(ql)?|pg|pglite|hyperdrive|miniflare)\b/i;

/** A database, its tools, or an adapter, but SQLite itself: named in SQLite's shared parts (#691). */
const otherThanSqlite = /\b(d1|wrangler|postgres(ql)?|pg|pglite|hyperdrive|miniflare)\b/i;

/** The entry's exports of SQLite's shared parts, each on one line: `export { sqliteSchema } from "./sqlite/schema.ts";`. */
const sqliteExports = /^export [^\n]* from "\.\/sqlite\/[\w-]+\.ts";$/gm;

/** The parts the SQLite family's plugins share, which name SQLite but no adapter of it. */
const sqliteFolder = join(command, "sqlite");

/** The registry of adapters, which is how the command finds their plugins and entries. */
const registry = /^const adapters: [^\n]*\{\n(?:[^\n]*\n)*?\};$/m;

/** The adapters' own plugins, which ship with the command, and say what's true of their database. */
const pluginsFolder = join(command, "adapters");

/** Every TypeScript file in a folder and the folders in it, but the plugins'. */
function filesIn(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (path === pluginsFolder) return [];
    if (entry.isDirectory()) return filesIn(path);
    return entry.name.endsWith(".ts") ? [path] : [];
  });
}

/** Each line of a file that names a database, as `path:line: text`. */
function namings(file: string): string[] {
  const source = readFileSync(file, "utf8").replace(registry, "").replace(sqliteExports, "");
  const named = file.startsWith(`${sqliteFolder}/`) ? otherThanSqlite : databaseName;
  return source
    .split("\n")
    .flatMap((line, index) =>
      named.test(line) ? [`${relative(root, file)}:${index + 1}: ${line.trim()}`] : [],
    );
}

// The command works for any adapter; what's true of one database is its plugin's to say (#284).
describe("the core's command", () => {
  test("names no database, its tools or an adapter, outside the registry of adapters and SQLite's shared parts", () => {
    expect(filesIn(command).flatMap(namings)).toEqual([]);
  });
});
