// A throwaway Postgres project for the command's tests: its package.json lists the library and pg, its tsconfig finds this repo's packages, and arbor.jsonc declares its databases; the schemas its databases are on, and migrating them.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll } from "vite-plus/test";
import { runMigrate } from "../../packages/arbor/cli/migrate/command.ts";
import { libraryPaths } from "./library-paths.ts";
import { openPgSchema, type PgSchema } from "./pg.ts";

const source = (path: string) => [new URL(`../../packages/${path}`, import.meta.url).pathname];

/** The packages a Postgres project imports, at their source in this repo. */
const pgPaths = {
  ...libraryPaths,
  "@forestfuture/arbor/postgresql": source("arbor/src/adapters/postgresql/index.ts"),
};

/** The project's databases, as arbor.jsonc declares them, by binding. */
export type PgDatabases = Record<string, Record<string, string>>;

/** Each database's entry with its adapter, unless it names one. */
const onPg = (databases: PgDatabases) =>
  Object.fromEntries(
    Object.entries(databases).map(([binding, entry]) => [
      binding,
      { adapter: "postgresql", ...entry },
    ]),
  );

/**
 * Writes a Postgres project in `cwd` (a folder outside the repo, so only these paths find the
 * library): its files by path, after its package.json, tsconfig.json and arbor.jsonc.
 */
export function writePgProject(
  cwd: string,
  databases: PgDatabases,
  files: Record<string, string> = {},
): string {
  const all = {
    "package.json": JSON.stringify({
      dependencies: { "@forestfuture/arbor": "*", pg: "*" },
    }),
    "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: pgPaths } }),
    "arbor.jsonc": JSON.stringify({ databases: onPg(databases) }, null, 2),
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  return cwd;
}

/** Schemas of their own on DATABASE_URL's server, one per call, dropped when the test file finishes. */
export function pgSchemas(): () => Promise<PgSchema> {
  const opened: PgSchema[] = [];
  afterAll(async () => {
    for (const schema of opened) await schema.dispose();
  });
  return async () => {
    const schema = await openPgSchema([]);
    opened.push(schema);
    return schema;
  };
}

/** Runs `arbor migrate` in `cwd`, as a person would, throwing with what it printed if it fails. */
export async function migratePgProject(cwd: string): Promise<string> {
  const output = new PassThrough();
  const said: string[] = [];
  output.on("data", (chunk: Buffer) => said.push(chunk.toString()));
  const io = { input: new PassThrough(), output, terminal: false };
  const code = await runMigrate({ cwd }, (line) => said.push(`${line}\n`), io);
  if (code !== 0) throw new Error(said.join(""));
  return said.join("");
}
