// A project's migrated local database as an integration reads it to write a migration of its own, such as Better Auth's `npx auth generate` (#749): its tables' columns and indexes, its adapter's migration code, and where the migration goes; or why it can't be read, as `arbor schema` says it.
import { join } from "node:path";
import type { AttributeType } from "../../src/metadata.ts";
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
import {
  chosenOf,
  readProject,
  type DatabaseSnapshot,
  type ProjectSnapshot,
} from "../project/snapshot.ts";
import { pendingRefusal } from "../schema/applied.ts";
import { keyTypesOf } from "../schema/tables.ts";
import { migrationFileName } from "./migration-file.ts";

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
  /** The next migration's path from the project's folder, named after `name` (`better_auth`). */
  migrationPath(name: string): string;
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
  project: ProjectSnapshot,
  db: DatabaseSnapshot,
  read: { tables: GeneratedTable[]; indexes: TableIndexes },
): LocalDatabase {
  const { adapter, database, migrationsDir } = db.target;
  const keys = keyTypesOf(read.tables);
  const tables = read.tables.map((table): [string, LocalTable] => [
    table.name,
    { columns: columnsOf(table), indexes: read.indexes[table.name] ?? [] },
  ]);
  return {
    binding: database.binding,
    tables: new Map(tables),
    migration: (change) => adapter.migration({ ...change, keys }),
    migrationPath: (name) => {
      const existing = (db.migrations ?? []).map((each) => each.name);
      return shown(project.cwd, join(migrationsDir, migrationFileName(existing, name, new Date())));
    },
  };
}

/** The database `binding` names, or the project's first, with its migrations read. */
async function chosen(
  cwd: string,
  binding?: string,
): Promise<[ProjectSnapshot, DatabaseSnapshot] | string> {
  const loaded = await loadDatabases(cwd);
  if (typeof loaded === "string") return loaded;
  const project = readProject(loaded, cwd, {});
  if (typeof project === "string") return project;
  const named = project.databases.map((db) => ({ db, binding: db.target.database.binding }));
  const found = chooseDatabase(named, binding);
  return typeof found === "string" ? found : [project, found.db];
}

/**
 * The project in `cwd`'s local database, the one its `arbor.jsonc` binds as `binding` or else its
 * first, read as `arbor schema` reads it; or why it can't be, as `arbor schema` says it: no
 * `arbor.jsonc`, a plugin that won't load, no migrations folder, a database not migrated or not
 * reached, or migrations it hasn't applied.
 */
export async function localDatabase(
  cwd: string,
  binding?: string,
): Promise<LocalDatabase | string> {
  const found = await chosen(cwd, binding);
  if (typeof found === "string") return found;
  const [project, db] = found;
  if (db.migrations === undefined) {
    return `No migrations folder at ${shown(cwd, db.target.migrationsDir)}/`;
  }
  const result = await db.target.adapter.readSchema(cwd, chosenOf(db));
  if (!result.ok) return result.errors.join("\n");
  return pendingRefusal(db, result.applied) ?? localOf(project, db, result);
}
