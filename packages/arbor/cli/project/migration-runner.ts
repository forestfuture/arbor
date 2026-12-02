// The one rule `arbor migrate` applies migrations by, wherever the command applies them itself: the folder's files in order, their versions, the pending ones, each applied with its version's row in one transaction, what happened, and the exit code (#691).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { versionsOf } from "./versions.ts";

/**
 * The table that records each applied migration's version, unless an adapter's plugin names its
 * own: one name on every adapter whose migrations the command applies itself.
 */
export const defaultMigrationsTable = "schema_migrations";

/** A migration file, and the version its name starts with. */
export interface MigrationFile {
  file: string;
  version: string;
  sql: string;
}

/** The migrations folder's files in the order they're applied (by version), or why they can't be. */
export function migrationFiles(dir: string): MigrationFile[] | string {
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith(".sql"));
  } catch {
    return `No migrations folder at ${dir}`;
  }
  const versions = versionsOf(names);
  if (typeof versions === "string") return versions;
  return [...versions].map(([file, version]) => ({
    file,
    version,
    sql: readFileSync(join(dir, file), "utf8"),
  }));
}

/** The database the runner migrates, as its family reaches it: its lock, its transaction and its SQL. */
export interface MigratedDatabase {
  /** The table that records each applied migration's version. */
  table: string;
  /** The version column's type, which the table is created with: `TEXT`. */
  versionType: string;
  /** The placeholder for the one value the runner binds, a version: `$1`, or `?`. */
  placeholder: string;
  /** Runs SQL (a migration's may be several statements) with its bound values; its rows. */
  query(sql: string, values?: readonly unknown[]): Promise<Record<string, unknown>[]>;
  /** Runs `body` in one transaction: committed once it resolves, rolled back if it throws. */
  transaction(body: () => Promise<void>): Promise<void>;
  /** Takes the family's lock for the run, if it has one: why it couldn't, if it couldn't. */
  lock?(): Promise<string | undefined>;
}

/** The versions already applied, once the table that records them is there. */
async function appliedVersions(database: MigratedDatabase): Promise<Set<string>> {
  const { table, versionType } = database;
  await database.query(`CREATE TABLE IF NOT EXISTS ${table} (version ${versionType} PRIMARY KEY)`);
  const rows = await database.query(`SELECT version FROM ${table}`);
  return new Set(rows.map((row) => String(row["version"])));
}

/** Applies one migration and records its version, in one transaction; why it failed, if it did. */
async function applyOne(
  database: MigratedDatabase,
  { sql, version }: MigrationFile,
): Promise<string | undefined> {
  const { table, placeholder } = database;
  try {
    await database.transaction(async () => {
      await database.query(sql);
      await database.query(`INSERT INTO ${table} (version) VALUES (${placeholder})`, [version]);
    });
    return undefined;
  } catch (error) {
    return (error as Error).message;
  }
}

/** Applies the files not applied yet, saying each; false once one fails, and none after it run. */
async function applyPending(
  database: MigratedDatabase,
  files: readonly MigrationFile[],
  say: (line: string) => void,
): Promise<boolean> {
  const applied = await appliedVersions(database).catch((error: unknown) => error as Error);
  if (applied instanceof Error) {
    say(`Couldn't read ${database.table}: ${applied.message}`);
    return false;
  }
  const pending = files.filter((file) => !applied.has(file.version));
  if (pending.length === 0) say("No migrations to apply");
  for (const file of pending) {
    const failure = await applyOne(database, file);
    if (failure !== undefined) {
      say(`${file.file} failed: ${failure}`);
      return false;
    }
    say(`Applied ${file.file}`);
  }
  return true;
}

/**
 * Applies the pending migrations of `files` to the database, holding its lock while it does. What
 * it does goes to `say`; it resolves to the exit code.
 */
export async function runMigrations(
  database: MigratedDatabase,
  files: readonly MigrationFile[],
  say: (line: string) => void,
): Promise<number> {
  const refused = await database.lock?.();
  if (refused !== undefined) {
    say(refused);
    return 1;
  }
  return (await applyPending(database, files, say)) ? 0 : 1;
}
