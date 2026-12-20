// A project's migrated local database as an integration reads it to write a migration of its own, such as Better Auth's `npx auth generate` (#749): its tables' columns and indexes, its adapter's migration code, and where the migration goes, having handed on what the adapters note; or why it can't be read, as `arbor schema` says it.
import { join } from "node:path";
import type { AttributeType } from "../../src/metadata.ts";
import type { EpochStorage } from "../../src/epoch-storage.ts";
import { underscore } from "../../src/naming.ts";
import type {
  GeneratedTable,
  MigrationChange,
  MigrationResult,
  TableIndex,
  TableIndexes,
} from "../adapter.ts";
import { chooseDatabase, loadDatabases } from "../project/databases.ts";
import { shown } from "../project/paths.ts";
import { chosenOf, readProject, type DatabaseSnapshot } from "../project/snapshot.ts";
import { pendingRefusal } from "../schema/applied.ts";
import { withDatetimeStorage } from "../schema/epoch-columns.ts";
import { keyTypesOf } from "../schema/tables.ts";
import { migrationFileName, patternRefusal } from "./migration-file.ts";

/** One of the local database's tables. */
export interface LocalTable {
  /** Each column's attribute type, by the column's name. */
  columns: ReadonlyMap<string, AttributeType>;
  indexes: readonly TableIndex[];
}

/** A project's migrated local database, and how a migration for it is written. */
export interface LocalDatabase {
  binding: string;
  /** Its tables, by name. */
  tables: ReadonlyMap<string, LocalTable>;
  /** A migration's SQL, in its adapter's dialect, with the key types of the tables it has. */
  migration(change: Omit<MigrationChange, "keys">): MigrationResult;
  /** The migration's path from the project's folder: the next in its migrations folder. */
  migrationPath: string;
  /** How it keeps a datetime, as its entry's `datetimeStorage` says; ISO text without it (#915). */
  datetimeStorage?: EpochStorage;
}

/** A table's columns, by name, as its attributes name them. */
function columnsOf(table: GeneratedTable): Map<string, AttributeType> {
  const specs = Object.entries(table.attributes);
  return new Map(
    specs.map(([attribute, spec]) => [spec.column ?? underscore(attribute), spec.type]),
  );
}

/** The database, read: its tables and how its migrations are written. */
function localOf(
  db: DatabaseSnapshot,
  read: { tables: GeneratedTable[]; indexes: TableIndexes },
  migrationPath: string,
): LocalDatabase {
  const { adapter, database, datetimeStorage } = db.target;
  const keys = keyTypesOf(read.tables);
  const storage = datetimeStorage !== undefined && { datetimeStorage };
  const tables = read.tables.map((table): [string, LocalTable] => [
    table.name,
    { columns: columnsOf(table), indexes: read.indexes[table.name] ?? [] },
  ]);
  return {
    binding: database.binding,
    tables: new Map(tables),
    migration: (change) => adapter.migration({ ...change, keys, ...storage }),
    migrationPath,
    ...storage,
  };
}

/** Where the migration named `name` goes: the next file in the database's migrations folder. */
function migrationPathOf(db: DatabaseSnapshot, name: string): string {
  const existing = (db.migrations ?? []).map((each) => each.name);
  return join(db.target.migrationsDir, migrationFileName(existing, name, new Date()));
}

/**
 * The database `binding` names, or the project's first, with its migrations read; having handed
 * `note` each note the project's adapters make about its databases.
 */
async function chosen(
  cwd: string,
  { binding, note }: LocalDatabaseOptions,
): Promise<DatabaseSnapshot | string> {
  const loaded = await loadDatabases(cwd);
  if (typeof loaded === "string") return loaded;
  for (const each of loaded.notes) note?.(each);
  const project = readProject(loaded, cwd, {});
  if (typeof project === "string") return project;
  const named = project.databases.map((db) => ({ db, binding: db.target.database.binding }));
  const found = chooseDatabase(named, binding);
  return typeof found === "string" ? found : found.db;
}

/** What `localDatabase` reads, and the migration it's for. */
export interface LocalDatabaseOptions {
  /** The database's binding; `arbor.jsonc`'s first database without one. */
  binding?: string;
  /** The migration's name, which names its file after a timestamp (`better_auth`). */
  migration: string;
  /**
   * Takes each note the project's adapters make about its databases, for a person, as soon as
   * they're loaded, so a refusal comes after them, as every command prints them.
   */
  note?: (note: string) => void;
}

/**
 * The project in `cwd`'s local database, the one its `arbor.jsonc` binds as `binding` or else its
 * first, read as `arbor schema` reads it, and where the migration goes; or why it can't be, as
 * `arbor schema` and `arbor g migration` say it: no `arbor.jsonc`, a plugin that won't load, no
 * migrations folder, a migrations pattern the file wouldn't match, a database not migrated or not
 * reached, or migrations it hasn't applied.
 */
export async function localDatabase(
  cwd: string,
  options: LocalDatabaseOptions,
): Promise<LocalDatabase | string> {
  const db = await chosen(cwd, options);
  if (typeof db === "string") return db;
  if (db.migrations === undefined) {
    return `No migrations folder at ${shown(cwd, db.target.migrationsDir)}/`;
  }
  const path = migrationPathOf(db, options.migration);
  const refusal = patternRefusal(cwd, db.target, path);
  if (refusal !== undefined) return refusal;
  const read = await db.target.adapter.readSchema(cwd, chosenOf(db));
  const result = withDatetimeStorage(read, db.target.datetimeStorage);
  if (!result.ok) return result.errors.join("\n");
  return pendingRefusal(db, result.applied) ?? localOf(db, result, shown(cwd, path));
}
