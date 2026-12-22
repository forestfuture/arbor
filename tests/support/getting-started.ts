// Getting started on each database but D1 (site/snippets/getting-started/databases/<database>/): its files are what the tutorial's commands write, and its app answers on Node through src/server.ts.
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, onTestFinished, vi } from "vite-plus/test";
import { runGenerate } from "../../packages/arbor/cli/generate/command.ts";
import { runInit } from "../../packages/arbor/cli/init/command.ts";
import { runMigrate } from "../../packages/arbor/cli/migrate/command.ts";
import { parseJsonc } from "../../packages/arbor/cli/project/config-file.ts";
import { libraryPaths } from "./library-paths.ts";
import { copyProject } from "./scratch.ts";

/** A database the tutorial covers besides D1, as its folder under databases/ names it. */
type TutorialDatabase = "postgres" | "mysql" | "sqlite";

const gettingStarted = new URL("../../site/snippets/getting-started/", import.meta.url).pathname;
const filesOf = (database: TutorialDatabase) => join(gettingStarted, "databases", database);

/** Each database's adapter, as `arbor init --adapter` names it, and the driver it needs. */
const adapters: Record<TutorialDatabase, { adapter: string; drivers: string[] }> = {
  postgres: { adapter: "postgresql", drivers: ["pg"] },
  mysql: { adapter: "mysql", drivers: ["mysql2"] },
  sqlite: { adapter: "sqlite", drivers: [] },
};

/** The tutorial's migration files, named for the clock the tests set. */
const migrationFiles = ["20261108090503_create_users.sql", "20261108090504_create_posts.sql"];

/** An app's package.json, listing the library and the database's driver. */
function packageJson(database: TutorialDatabase): string {
  const names = ["@forestfuture/arbor", ...adapters[database].drivers];
  return JSON.stringify({ dependencies: Object.fromEntries(names.map((name) => [name, "*"])) });
}

/** A config file's settings. */
const configOf = (path: string) => parseJsonc(readFileSync(path, "utf8"));

/**
 * Runs the tutorial's `init` and two `g model` commands in `folder/my-app`, as a reader would in
 * the Worker project their prerequisites made (`runtime: "worker"`) or on Node.
 */
async function runTheCommands(
  folder: string,
  database: TutorialDatabase,
  runtime: "worker" | "node",
): Promise<string> {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-08T09:05:03Z"));
  onTestFinished(() => void vi.useRealTimers());
  const cwd = join(folder, "my-app");
  mkdirSync(cwd);
  writeFileSync(join(cwd, "package.json"), packageJson(database));
  if (runtime === "worker")
    cpSync(join(filesOf(database), "wrangler.jsonc"), join(cwd, "wrangler.jsonc"));
  const quiet = () => {};
  await runInit(
    { cwd, adapter: runtime === "node" ? adapters[database].adapter : undefined },
    quiet,
  );
  const user = ["email:string!:unique", "isActive:boolean!=true"];
  await runGenerate({ cwd, kind: "model", name: "User", columns: user }, quiet);
  const post = ["user:references", "title:string!", "publishedAt:datetime"];
  await runGenerate({ cwd, kind: "model", name: "Post", columns: post }, quiet);
  return cwd;
}

/**
 * Expects the committed arbor.jsonc for `runtime` (`node/arbor.jsonc` on Node for Postgres and
 * MySQL), and the database's migrations, to be what the commands write. SQLite's migrations are
 * D1's, which the page shows for both.
 */
export async function expectTheCommandsOutput(
  folder: string,
  database: TutorialDatabase,
  runtime: "worker" | "node",
): Promise<void> {
  const cwd = await runTheCommands(folder, database, runtime);
  const config = runtime === "node" && database !== "sqlite" ? "node/arbor.jsonc" : "arbor.jsonc";
  expect(configOf(join(cwd, "arbor.jsonc"))).toEqual(configOf(join(filesOf(database), config)));
  const migrations = database === "sqlite" ? gettingStarted : filesOf(database);
  for (const file of migrationFiles) {
    const path = join("migrations", file);
    expect([path, readFileSync(join(cwd, path), "utf8")]).toEqual([
      path,
      readFileSync(join(migrations, path), "utf8"),
    ]);
  }
}

/**
 * A copy of the tutorial's app on `database`, at the local database `entry` declares, migrated with
 * `arbor migrate`, which writes its schema. Its tsconfig finds the library at its source here.
 */
export async function migratedApp(
  folder: string,
  database: TutorialDatabase,
  entry: Record<string, string>,
): Promise<string> {
  const cwd = join(folder, "my-app");
  copyProject(gettingStarted, cwd);
  rmSync(join(cwd, "databases"), { recursive: true });
  if (database !== "sqlite") {
    rmSync(join(cwd, "migrations"), { recursive: true });
    cpSync(join(filesOf(database), "migrations"), join(cwd, "migrations"), { recursive: true });
  }
  const { adapter } = adapters[database];
  const config = { databases: { DATABASE_URL: { adapter, ...entry } } };
  writeFileSync(join(cwd, "arbor.jsonc"), JSON.stringify(config));
  writeFileSync(join(cwd, "package.json"), packageJson(database));
  const paths = { ...libraryPaths, [`@forestfuture/arbor/${adapter}`]: adapterSource(adapter) };
  writeFileSync(join(cwd, "tsconfig.json"), JSON.stringify({ compilerOptions: { paths } }));
  const said: string[] = [];
  const io = { input: new PassThrough(), output: new PassThrough(), terminal: false };
  const code = await runMigrate({ cwd }, (line) => said.push(line), io);
  if (code !== 0) throw new Error(said.join("\n"));
  return cwd;
}

const adapterSource = (adapter: string) => [
  new URL(`../../packages/arbor/src/adapters/${adapter}/index.ts`, import.meta.url).pathname,
];

/**
 * The app's src/server.ts, run with this repo's TypeScript runner as the tutorial runs it with tsx,
 * with DATABASE_URL set (a file's path, on SQLite); stopped after the test.
 */
export async function serveOnNode(cwd: string, databaseUrl: string): Promise<URL> {
  const port = String(await freePort());
  // In a process group of its own, so stopping it stops the Node process vpx starts too, and its
  // connections close before the test's database is dropped.
  const server = spawn("vpx", ["src/server.ts"], {
    cwd,
    env: { ...process.env, DATABASE_URL: databaseUrl, PORT: port },
    stdio: ["ignore", "ignore", "inherit"],
    detached: true,
  });
  const exited = once(server, "exit");
  onTestFinished(async () => {
    stop(server);
    await exited;
  });
  const url = new URL(`http://localhost:${port}/`);
  await answered(url, server);
  return url;
}

/**
 * Settles once the app answers at `url`, trying every 200 ms for 20 seconds. Throws at once if the
 * app exits first, as when its port is taken.
 */
async function answered(url: URL, server: ChildProcess): Promise<void> {
  const [timeout, interval] = [20_000, 200];
  const deadline = performance.now() + timeout;
  for (;;) {
    if (hasExited(server)) {
      throw new Error(
        `The app exited (${server.exitCode ?? server.signalCode}) before answering at ${url.href}`,
      );
    }
    try {
      // Bounded by the deadline too, for an app that takes the connection and never answers.
      const signal = AbortSignal.timeout(Math.max(Math.ceil(deadline - performance.now()), 1));
      await fetch(url, { signal });
      return;
    } catch (error) {
      // fetch fails with a TypeError while nothing listens; anything else is thrown as it is.
      if (!(error instanceof TypeError) || performance.now() >= deadline) throw error;
    }
    // oxlint-disable-next-line arbor/no-fixed-delay -- it only paces polling the app's state
    await sleep(interval);
  }
}

/** Whether `server` has exited, by its code or a signal. */
function hasExited(server: ChildProcess): boolean {
  return server.exitCode !== null || server.signalCode !== null;
}

/**
 * Stops the process group `server` leads, which stays while any process in it runs, even once
 * `server` has exited; a group already gone is left as it is.
 */
function stop(server: ChildProcess): void {
  try {
    process.kill(-server.pid!, "SIGTERM");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

/**
 * A port no socket holds now, as the system picks one for a server listening on port 0, on every
 * address as the app listens. Closed before it's returned, so the app can take it.
 */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/** Signs Jane up twice, then lists the users, as the tutorial's Trying it does with curl. */
export async function expectTheTutorialsRequests(url: URL): Promise<void> {
  const signUp = () => fetch(url, { method: "POST", body: '{"email":"Jane@Example.com"}' });
  const created = await signUp();
  expect(created.status).toBe(201);
  const again = await signUp();
  expect([again.status, await again.json()]).toEqual([
    422,
    { errors: ["Email has already been taken"] },
  ]);
  const users = (await (await fetch(url)).json()) as {
    email: string;
    posts: { title: string }[];
  }[];
  expect(users.map(({ email, posts }) => [email, posts.map((post) => post.title)])).toEqual([
    ["jane@example.com", ["Hello, world"]],
  ]);
}
