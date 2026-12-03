// A throwaway /mysql project for the command's tests: its package.json lists the library and mysql2, its tsconfig finds this repo's packages, and arbor.jsonc declares its databases.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { libraryPaths } from "./library-paths.ts";

const source = (path: string) => [new URL(`../../packages/${path}`, import.meta.url).pathname];

/** The packages a /mysql project imports, at their source in this repo. */
const mysqlPaths = {
  ...libraryPaths,
  "@forestfuture/arbor/mysql": source("arbor/src/adapters/mysql/index.ts"),
};

/** The project's databases, as arbor.jsonc declares them, by binding. */
export type MysqlDatabases = Record<string, Record<string, unknown>>;

/** Each database's entry with its adapter, unless it names one. */
const onMysql = (databases: MysqlDatabases) =>
  Object.fromEntries(
    Object.entries(databases).map(([binding, entry]) => [binding, { adapter: "mysql", ...entry }]),
  );

/**
 * Writes a /mysql project in `cwd` (a folder outside the repo, so only these paths find the
 * library): its files by path, after its package.json, tsconfig.json and arbor.jsonc.
 */
export function writeMysqlProject(
  cwd: string,
  databases: MysqlDatabases,
  files: Record<string, string> = {},
): string {
  const all = {
    "package.json": JSON.stringify({
      dependencies: { "@forestfuture/arbor": "*", mysql2: "*" },
    }),
    "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: mysqlPaths } }),
    "arbor.jsonc": JSON.stringify({ databases: onMysql(databases) }, null, 2),
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  return cwd;
}
