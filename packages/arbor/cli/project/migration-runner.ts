// The one rule `arbor migrate` applies migrations by, wherever the command applies them itself: the folder's files in order, their versions, the pending ones, each applied with its version's row in one transaction unless another run applied it meanwhile, or only recorded (#903), what happened, and the exit code (#691); and the record's default name, and what isn't a record.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { quoteIdentifier } from "../../src/sql/quote.ts";
import { versionsOf } from "./versions.ts";

/**
 * The table that records each applied migration's version, unless an adapter's plugin names its
 * own: one name on every adapter whose migrations the command applies itself.
 */
export const defaultMigrationsTable = "schema_migrations";

/**
 * Why `table` isn't a record of applied migrations, given its columns, if it isn't: it has no
 * `version` column, as another tool's record given its name may not.
 */
export function recordRefusal(table: string, columns: readonly string[]): string | undefined {
  if (columns.some((column) => column.toLowerCase() === "version")) return undefined;
  return `${table} has no version column, so it isn't the record \`arbor migrate\` keeps of the migrations it applied; rename it, then run \`arbor migrate\` again`;
}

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

/**
 * A migration that failed at one of its statements, which a family that runs them one at a time
 * names: `at statement 3 of 4`, and why, with what the failure left behind.
 */
export class StatementFailure extends Error {
  readonly at: string;

  constructor(at: string, message: string) {
    super(message);
    this.at = at;
  }
}

/** The database the runner migrates, as its family reaches it: its lock, its transaction and its SQL. */
export interface MigrationTarget {
  /** The table that records each applied migration's version. */
  table: string;
  /** Quotes the table's name, as the family quotes a name: `"schema_migrations"` unless it says. */
  quote?: (name: string) => string;
  /** The version column's type, which the table is created with: `TEXT`. */
  versionType: string;
  /** The placeholder for the one value the runner binds, a version: `$1`, or `?`. */
  placeholder: string;
  /** Runs SQL (a migration's may be several statements) with its bound values; its rows. */
  query(sql: string, values?: readonly unknown[]): Promise<Record<string, unknown>[]>;
  /**
   * Runs a migration's SQL, which may be several statements, when `query` runs only one at a time,
   * as a prepared statement does. It may throw a `StatementFailure`, naming the statement.
   */
  exec?(sql: string): Promise<void>;
  /** The names of a table's columns. */
  columns(table: string): Promise<string[]>;
  /** Runs `body` in one transaction: committed once it resolves, rolled back if it throws. */
  transaction(body: () => Promise<void>): Promise<void>;
  /** Takes the family's lock for the run, if it has one: why it couldn't, if it couldn't. */
  lock?(): Promise<string | undefined>;
}

/** The record's name, quoted as its family quotes a name. */
const quotedTable = (database: MigrationTarget) =>
  database.quote === undefined ? quoteIdentifier(database.table) : database.quote(database.table);

/**
 * The versions already applied, once the table that records them is there; or why they can't be
 * read, such as a table of that name that isn't a record of versions.
 */
async function appliedVersions(database: MigrationTarget): Promise<Set<string> | string> {
  const { table, versionType } = database;
  const name = quotedTable(database);
  try {
    await database.query(`CREATE TABLE IF NOT EXISTS ${name} (version ${versionType} PRIMARY KEY)`);
    const refused = recordRefusal(table, await database.columns(table));
    if (refused !== undefined) return refused;
    const rows = await database.query(`SELECT version FROM ${name}`);
    return new Set(rows.map((row) => String(row["version"])));
  } catch (error) {
    return `Couldn't read ${table}: ${(error as Error).message}`;
  }
}

/** Whether the version is recorded as applied, read inside the transaction about to apply it. */
async function isRecorded(database: MigrationTarget, version: string): Promise<boolean> {
  const select = `SELECT version FROM ${quotedTable(database)} WHERE version = ${database.placeholder}`;
  return (await database.query(select, [version])).length > 0;
}

/**
 * What became of one migration: applied, skipped since another run applied it, or why it failed,
 * and at which statement when its family says.
 */
type Outcome = "applied" | "skipped" | { failed: string; at?: string };

/**
 * Applies one migration and records its version, in one transaction, unless another run applied
 * it after this one read the versions.
 */
async function applyOne(
  database: MigrationTarget,
  { sql, version }: MigrationFile,
): Promise<Outcome> {
  let outcome: Outcome = "skipped";
  try {
    await database.transaction(async () => {
      if (await isRecorded(database, version)) return;
      await (database.exec === undefined ? database.query(sql) : database.exec(sql));
      const insert = `INSERT INTO ${quotedTable(database)} (version) VALUES (${database.placeholder})`;
      await database.query(insert, [version]);
      outcome = "applied";
    });
    return outcome;
  } catch (error) {
    const { message } = error as Error;
    return error instanceof StatementFailure
      ? { failed: message, at: error.at }
      : { failed: message };
  }
}

/**
 * Records one migration's version without running it (#903), in one transaction, unless another
 * run recorded it meanwhile.
 */
async function markOne(database: MigrationTarget, { version }: MigrationFile): Promise<Outcome> {
  let outcome: Outcome = "skipped";
  try {
    await database.transaction(async () => {
      if (await isRecorded(database, version)) return;
      const insert = `INSERT INTO ${quotedTable(database)} (version) VALUES (${database.placeholder})`;
      await database.query(insert, [version]);
      outcome = "applied";
    });
    return outcome;
  } catch (error) {
    return { failed: (error as Error).message };
  }
}

/** Whether a run applies the pending migrations, or only records them as applied (#903). */
export type RunMode = "apply" | "mark";

/** What a run does with each pending migration, and what it says for one and for none. */
interface Mode {
  each: (database: MigrationTarget, file: MigrationFile) => Promise<Outcome>;
  done: (file: string) => string;
  none: string;
}

const modes: Record<RunMode, Mode> = {
  apply: {
    each: applyOne,
    done: (file: string) => `Applied ${file}`,
    none: "No migrations to apply",
  },
  mark: {
    each: markOne,
    done: (file: string) => `Marked ${file} as applied`,
    none: "No migrations to mark",
  },
};

/**
 * Applies (or marks) the files not applied yet, saying each, and skipping one another run applied
 * meanwhile; false once one fails, and none after it run.
 */
async function applyPending(
  database: MigrationTarget,
  files: readonly MigrationFile[],
  say: (line: string) => void,
  mode: RunMode,
): Promise<boolean> {
  const applied = await appliedVersions(database);
  if (typeof applied === "string") {
    say(applied);
    return false;
  }
  const { each, done, none } = modes[mode];
  let anyApplied = false;
  for (const file of files.filter((pending) => !applied.has(pending.version))) {
    const outcome = await each(database, file);
    if (typeof outcome === "object") {
      say(
        `${file.file} failed${outcome.at === undefined ? "" : ` ${outcome.at}`}: ${outcome.failed}`,
      );
      return false;
    }
    if (outcome === "applied") say(done(file.file));
    anyApplied ||= outcome === "applied";
  }
  if (!anyApplied) say(none);
  return true;
}

/**
 * Applies the pending migrations of `files` to the database, or with `mode` "mark" records them as
 * applied without running them, holding its lock while it does. What it does goes to `say`; it
 * resolves to the exit code.
 */
export async function runMigrations(
  database: MigrationTarget,
  files: readonly MigrationFile[],
  say: (line: string) => void,
  mode: RunMode = "apply",
): Promise<number> {
  const refused = await database.lock?.();
  if (refused !== undefined) {
    say(refused);
    return 1;
  }
  return (await applyPending(database, files, say, mode)) ? 0 : 1;
}
