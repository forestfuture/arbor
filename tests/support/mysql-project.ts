// A throwaway /mysql project for the command's tests: its package.json lists the library and mysql2, its tsconfig finds this repo's packages, and arbor.jsonc declares its databases.
import { libraryPaths } from "./library-paths.ts";
import { writeFiles } from "./scratch.ts";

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
  writeFiles(cwd, all);
  return cwd;
}
