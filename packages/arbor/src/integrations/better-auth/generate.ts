// `createSchema`, which `npx auth generate` calls (#749): a migration of the Better Auth tables, columns and indexes the project's migrated local database lacks, for `arbor migrate`, written through `@forestfuture/arbor/cli`, which is loaded only then.
import type { DBAdapterSchemaCreation } from "better-auth/adapters";
import { written, type MigrationTable, type Wanted } from "./migration.ts";
import { missingFrom, type LocalTable } from "./missing.ts";
import { bindingOf } from "./tables.ts";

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
}

/** What the command's entry gives `createSchema`. */
interface CommandEntry {
  localDatabase: (
    cwd: string,
    options: { binding?: string; migration: string },
  ) => Promise<LocalDatabase | string>;
}

/** The folder `npx auth generate` runs in, whose `arbor.jsonc` names the project's databases. */
function workingDirectory(): string {
  return (globalThis as { process?: { cwd?(): string } }).process?.cwd?.() ?? ".";
}

/**
 * The project's local database, the one bound as `binding` or else its first, read by the
 * command's entry; or, thrown, why it can't be.
 */
async function readLocal(binding: string | undefined): Promise<LocalDatabase> {
  const { localDatabase } = (await import(/* @vite-ignore */ commandEntry)) as CommandEntry;
  const local = await localDatabase(workingDirectory(), { binding, migration: "better_auth" });
  if (typeof local === "string") throw new Error(local);
  return local;
}

/**
 * The migration `npx auth generate` writes for Better Auth's tables: what the project's local
 * database lacks (the one the mapped Models are built on, or else `arbor.jsonc`'s first), in a
 * new file in its migrations folder, saying to run `arbor migrate`. Its `code` is empty when
 * nothing is missing. `file`, from `--output`, is refused.
 */
export async function createSchema(
  wanted: Wanted,
  file: string | undefined,
): Promise<DBAdapterSchemaCreation> {
  if (file !== undefined) {
    throw new Error(
      `npx auth generate writes the migration to the database's migrations folder, so it takes no --output; run it without --output ${file}`,
    );
  }
  const local = await readLocal(bindingOf(wanted.models ?? {}));
  const { changes, notes } = missingFrom(wanted, local.tables);
  const code = written(changes, (change) => local.migration(change));
  const path = local.migrationPath;
  for (const note of notes) console.log(`Note: ${note}`);
  if (code !== "") console.log("Run `arbor migrate`");
  return { code, path };
}
