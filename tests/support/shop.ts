// A project for the console's tests: a users table in its local D1, a User Model, and a Wrangler
// config. Inside the repo, it finds this repo's wrangler, and its tsconfig finds the library's
// source, as an app's finds its own copies.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { openLocalBinding } from "../../packages/arbor/cli/adapters/d1/binding.ts";
import type { ChosenDatabase } from "../../packages/arbor/cli/adapter.ts";
import { d1Config } from "./d1-config.ts";
import type { TestDatabase } from "./d1.ts";
import { libraryPaths } from "./library-paths.ts";
import { writeFiles } from "./scratch.ts";

/** The project's one D1 binding, as the console would choose it. */
export function chosen(cwd: string): ChosenDatabase {
  const entry = { binding: "DB", database_name: "shop", database_id: "local-shop" };
  const configFile = join(cwd, "wrangler.jsonc");
  const migrationsDir = join(cwd, "migrations");
  return { binding: "DB", entry, configFile, migrationsDir, migrationsTable: "d1_migrations" };
}

/** A project, in the folder `scratch` makes, with its local database seeded: Alice, id 1. */
export async function shop(scratch: (prefix: string) => string): Promise<string> {
  const cwd = scratch("console-command-");
  const files: Record<string, string> = {
    "wrangler.jsonc": JSON.stringify({
      d1_databases: [{ binding: "DB", database_name: "shop", database_id: "local-shop" }],
    }),
    "arbor.jsonc": d1Config("DB"),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { paths: libraryPaths },
    }),
    "src/models/application-record.ts": `
      import { Model } from "@forestfuture/arbor";
import { d1 } from "@forestfuture/arbor/d1";
      export abstract class ApplicationRecord extends Model {
        static override schema = {
          adapter: d1({ binding: "DB" }),
          tables: {
            users: { attributes: { id: "integer", name: "string", email: "string" }, primaryKey: "id" },
          },
          models: { User: "users" },
        };
      }
    `,
    "src/models/user.ts": `
      import { ApplicationRecord } from "./application-record";
      export class User extends ApplicationRecord {}
    `,
  };
  writeFiles(cwd, files);
  const opened = await openLocalBinding(cwd, chosen(cwd));
  if (typeof opened === "string") throw new Error(opened);
  const db = opened.binding as TestDatabase;
  await db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, email TEXT)");
  await db.exec("INSERT INTO users (id, name, email) VALUES (1, 'Alice', 'alice@example.com')");
  await opened.dispose();
  return cwd;
}

/** The repo's own Wrangler's command line script. */
const realWranglerBin = join(
  dirname(fileURLToPath(import.meta.resolve("wrangler/package.json"))),
  "bin/wrangler.js",
);

/**
 * The stand-in's command line script: it logs each command, answers `d1 export --remote` (writing
 * the `database_id`s of the config it was given to `exported-ids.json`) with a
 * dump of a remote database whose user 1 is "Remote Alice" (and a presigned URL in its output, as
 * Wrangler prints one), or fails it when `export-fails` is in the project, or writes the dump and
 * never finishes when `export-hangs` is (its pid in `export-pid`); and runs the repo's Wrangler for
 * every other command.
 */
function wranglerScript(cwd: string): string {
  const dump = [
    "PRAGMA defer_foreign_keys=TRUE;",
    "CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, email TEXT);",
    "INSERT INTO \"users\" VALUES(1,'Remote Alice','alice@example.com');",
  ].join("\n");
  return `import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
    import { spawnSync } from "node:child_process";
    const args = process.argv.slice(2);
    appendFileSync(${JSON.stringify(join(cwd, "wrangler-commands.jsonl"))}, JSON.stringify(args) + "\\n");
    if (args[0] === "d1" && args[1] === "export") {
      if (existsSync(${JSON.stringify(join(cwd, "export-fails"))})) {
        console.error("✘ [ERROR] Export failed: see https://presigned.example/dump?X-Amz-Signature=secret");
        process.exit(1);
      }
      const config = JSON.parse(readFileSync(args[args.indexOf("--config") + 1], "utf8"));
      writeFileSync(${JSON.stringify(join(cwd, "exported-ids.json"))}, JSON.stringify(config.d1_databases.map((entry) => entry.database_id)));
      writeFileSync(args[args.indexOf("--output") + 1], ${JSON.stringify(dump)});
      if (existsSync(${JSON.stringify(join(cwd, "export-hangs"))})) {
        writeFileSync(${JSON.stringify(join(cwd, "export-pid"))}, String(process.pid));
        setInterval(() => {}, 1000);
      } else {
      console.log("Downloading from https://presigned.example/dump?X-Amz-Signature=secret");
      process.exit(0);
      }
    } else {
    const run = spawnSync(process.execPath, [${JSON.stringify(realWranglerBin)}, ...args], { stdio: "inherit" });
    process.exit(run.status ?? 1);
    }`;
}

/**
 * A project whose own `wrangler` is the repo's, except that every `getPlatformProxy` is logged
 * and answered from the project's local database: a stand-in for Cloudflare, so a "remote"
 * session can be driven without an account. Returns the folder and what wrangler was asked.
 */
export async function remoteProject(
  scratch: (prefix: string) => string,
  entry?: Record<string, unknown>,
) {
  const cwd = await shop(scratch);
  if (entry !== undefined) {
    writeFileSync(join(cwd, "wrangler.jsonc"), JSON.stringify({ d1_databases: [entry] }));
    writeFileSync(join(cwd, "arbor.jsonc"), d1Config(String(entry.binding)));
  }
  const real = import.meta.resolve("wrangler");
  const log = join(cwd, "wrangler-calls.jsonl");
  mkdirSync(join(cwd, "node_modules/wrangler/bin"), { recursive: true });
  writeFileSync(
    join(cwd, "node_modules/wrangler/package.json"),
    '{ "name": "wrangler", "type": "module", "exports": { ".": "./index.js", "./package.json": "./package.json" } }',
  );
  writeFileSync(join(cwd, "node_modules/wrangler/bin/wrangler.js"), wranglerScript(cwd));
  writeFileSync(
    join(cwd, "node_modules/wrangler/index.js"),
    `import { appendFileSync, existsSync } from "node:fs";
     import { getPlatformProxy as real } from ${JSON.stringify(real)};
     export async function getPlatformProxy(options) {
       const { remoteBindings, persist } = options;
       appendFileSync(${JSON.stringify(log)}, JSON.stringify({ remoteBindings, persist }) + "\\n");
       const proxy = await real({
         ...options,
         remoteBindings: false,
         persist: remoteBindings ? { path: ${JSON.stringify(join(cwd, ".wrangler/state/v3"))} } : persist,
       });
       return {
         ...proxy,
         dispose: async () => {
           await proxy.dispose();
           if (existsSync(${JSON.stringify(join(cwd, "wont-stop"))})) throw new Error("proxy would not stop");
         },
       };
     }`,
  );
  const asked = () =>
    existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as object)
      : [];
  const commands = () =>
    existsSync(join(cwd, "wrangler-commands.jsonl"))
      ? readFileSync(join(cwd, "wrangler-commands.jsonl"), "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as string[])
      : [];
  return { cwd, asked, commands };
}
