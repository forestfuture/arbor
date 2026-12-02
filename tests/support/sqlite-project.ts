// A throwaway /sqlite project for the command's tests: its package.json lists the library, its tsconfig finds this repo's packages, and arbor.jsonc declares its databases; and running `arbor migrate` on it.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { runMigrate } from "../../packages/arbor/cli/migrate/command.ts";
import { libraryPaths } from "./library-paths.ts";

const source = (path: string) => [new URL(`../../packages/${path}`, import.meta.url).pathname];

/** The packages a /sqlite project imports, at their source in this repo. */
const sqlitePaths = {
  ...libraryPaths,
  "@forestfuture/arbor/sqlite": source("arbor/src/adapters/sqlite/index.ts"),
};

/** The project's databases, as arbor.jsonc declares them, by binding. */
export type SqliteDatabases = Record<string, Record<string, unknown>>;

/** Each database's entry with its adapter, unless it names one. */
const onSqlite = (databases: SqliteDatabases) =>
  Object.fromEntries(
    Object.entries(databases).map(([binding, entry]) => [binding, { adapter: "sqlite", ...entry }]),
  );

/**
 * Writes a /sqlite project in `cwd` (a folder outside the repo, so only these paths find the
 * library): its files by path, after its package.json, tsconfig.json and arbor.jsonc.
 */
export function writeSqliteProject(
  cwd: string,
  databases: SqliteDatabases = { DATABASE_URL: {} },
  files: Record<string, string> = {},
): string {
  const all = {
    "package.json": JSON.stringify({ dependencies: { "@forestfuture/arbor": "*" } }),
    "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: sqlitePaths } }),
    "arbor.jsonc": JSON.stringify({ databases: onSqlite(databases) }, null, 2),
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  return cwd;
}

/** Runs `arbor migrate` in `cwd` with these options; its code, what it printed, and its lines. */
export async function migrateSqliteProject(cwd: string, options: object = {}) {
  const output = new PassThrough();
  let printed = "";
  output.on("data", (chunk: Buffer) => (printed += chunk.toString()));
  const lines: string[] = [];
  const io = { input: new PassThrough(), output, terminal: false };
  const code = await runMigrate({ cwd, ...options }, (line) => lines.push(line), io);
  return { code, printed, lines };
}
