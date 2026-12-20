// `createSchema`, which `npx auth generate` calls (#749): a migration of the Better Auth tables, columns and indexes the project's migrated local database lacks, for `arbor migrate`, written through `@forestfuture/arbor/cli`, which is loaded only then.
import type { EpochStorage } from "@forestfuture/arbor";
import type { DBAdapterSchemaCreation } from "better-auth/adapters";
import type { MigrationTable, Wanted } from "./migration.ts";
import { betterAuthMigration, type LocalTable } from "./missing.ts";
import { bindingOf, datetimeStorageOf } from "./tables.ts";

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
  /** Its tables, by name. */
  tables: ReadonlyMap<string, LocalTable>;
  /** A migration's SQL, in its adapter's dialect. */
  migration(
    change: Omit<MigrationTable, "keys">,
  ): { ok: true; sql: string; notes?: string[] } | { ok: false; error: string };
  /** The migration's path from the project's folder: the next in its migrations folder. */
  migrationPath: string;
  /** How it keeps a datetime, as its entry in `arbor.jsonc` says; ISO text without it. */
  datetimeStorage?: EpochStorage;
}

/** What the command's entry gives `createSchema`. */
interface CommandEntry {
  localDatabase: (
    cwd: string,
    options: { binding?: string; migration: string; note?: (note: string) => void },
  ) => Promise<LocalDatabase | string>;
}

/** The folder `npx auth generate` runs in, whose `arbor.jsonc` names the project's databases. */
function workingDirectory(): string {
  return (globalThis as { process?: { cwd?(): string } }).process?.cwd?.() ?? ".";
}

/** Prints a note for the person running `npx auth generate`, as `arbor` prints one. */
function printNote(note: string): void {
  console.log(`Note: ${note}`);
}

/**
 * The project's local database, the one bound as `binding` or else its first, read by the
 * command's entry, having printed what the project's adapters note about its databases; or,
 * thrown, why it can't be.
 */
async function readLocal(binding: string | undefined): Promise<LocalDatabase> {
  const { localDatabase } = (await import(/* @vite-ignore */ commandEntry)) as CommandEntry;
  const local = await localDatabase(workingDirectory(), {
    binding,
    migration: "better_auth",
    note: printNote,
  });
  if (typeof local === "string") throw new Error(local);
  return local;
}

/**
 * Why the adapter can't write to the database, when it keeps a datetime another way than the
 * database's entry in `arbor.jsonc` says (#915), saying which to set.
 */
function storageRefusal(local: LocalDatabase, kept: EpochStorage | undefined): string | undefined {
  if (local.datetimeStorage === kept) return undefined;
  const { binding, datetimeStorage } = local;
  const forms = `${datetimeStorage ?? "ISO text"}, but arborAdapter keeps them as ${kept ?? "ISO text"}`;
  const refusal = `arbor.jsonc keeps ${binding}'s datetimes as ${forms}`;
  if (datetimeStorage === undefined) {
    return `${refusal}; set "datetimeStorage": "${kept}" in ${binding}'s entry`;
  }
  return `${refusal}; pass it datetimeStorage: "${datetimeStorage}"`;
}

/** The folder a path from the project's folder is in, as `migrations/`. */
function folderOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "the project's folder" : path.slice(0, slash + 1);
}

/**
 * The migration `npx auth generate` writes for Better Auth's tables: what the project's local
 * database lacks (the one the mapped Models are built on, or else `arbor.jsonc`'s first), in a
 * new file in its migrations folder, saying to run `arbor migrate`. Its `code` is empty when
 * nothing is missing. `file`, from `--output`, is refused, naming the folder, and so is an
 * adapter that keeps a datetime another way than the database does.
 */
export async function createSchema(
  wanted: Wanted,
  file: string | undefined,
): Promise<DBAdapterSchemaCreation> {
  const local = await readLocal(bindingOf(wanted.models ?? {}));
  if (file !== undefined) {
    const folder = folderOf(local.migrationPath);
    throw new Error(
      `npx auth generate writes the migration to ${folder}, so it takes no --output; run it without --output ${file}`,
    );
  }
  const refusal = storageRefusal(
    local,
    datetimeStorageOf(wanted.models ?? {}, wanted.datetimeStorage),
  );
  if (refusal !== undefined) throw new Error(refusal);
  const write = (change: MigrationTable) => local.migration(change);
  const { sql, notes } = betterAuthMigration(wanted, write, local.tables);
  notes.forEach(printNote);
  if (sql !== "") console.log("Run `arbor migrate`");
  return { code: sql, path: local.migrationPath };
}
