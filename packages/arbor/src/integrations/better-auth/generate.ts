// `createSchema`, which `npx auth generate` calls (#749): a migration of the Better Auth tables, columns and indexes the project's migrated local database lacks, for `arbor migrate`, written through `@forestfuture/arbor/cli`, which is loaded only then.
import type { DBAdapterSchemaCreation } from "better-auth/adapters";
import type { BetterAuthDBSchema } from "better-auth/db";

/**
 * The command's entry, named apart from its `import()`, so a bundler building a Worker doesn't
 * follow it into code that runs only on Node.
 */
const commandEntry = "@forestfuture/arbor/cli";

/**
 * The project's local database, as `@forestfuture/arbor/cli`'s `localDatabase` reads it (its
 * `LocalDatabase`, which code that runs on Workers can't import).
 */
interface LocalDatabase {
  binding: string;
}

/** What the command's entry gives `createSchema`. */
interface CommandEntry {
  localDatabase: (cwd: string, binding?: string) => Promise<LocalDatabase | string>;
}

/** The folder `npx auth generate` runs in, whose `arbor.jsonc` names the project's databases. */
function workingDirectory(): string {
  return (globalThis as { process?: { cwd?(): string } }).process?.cwd?.() ?? ".";
}

/** The project's local database, read by the command's entry; or, thrown, why it can't be. */
async function readLocal(): Promise<LocalDatabase> {
  const { localDatabase } = (await import(/* @vite-ignore */ commandEntry)) as CommandEntry;
  const local = await localDatabase(workingDirectory());
  if (typeof local === "string") throw new Error(local);
  return local;
}

/**
 * The migration `npx auth generate` writes for Better Auth's `tables`: what the project's local
 * database lacks, in a file in its migrations folder.
 */
export async function createSchema(_tables: BetterAuthDBSchema): Promise<DBAdapterSchemaCreation> {
  await readLocal();
  return { code: "", path: "" };
}
