// What an adapter's plugin gives the `arbor` command (#278): its project config, schema reader, migrations and console database.
import type { PrimaryKey } from "../src/primary-key.ts";
import type { EpochStorage } from "../src/epoch-storage.ts";
import type { AttributeType } from "../src/metadata.ts";
import type { ColumnArg } from "./generate/columns.ts";
import type { RunMode } from "./project/migration-runner.ts";

/** One database a project declares, and where its migrations are. */
export interface DatabaseConfig {
  /** Its name in the app's config, which a generated schema names: its **Binding** (`DB`). */
  binding: string;
  /** Relative to its config file's folder. */
  migrationsDir: string;
  /** A glob for migrations in nested folders, from the config's `patternSetting`. */
  migrationsPattern?: string;
  /**
   * The adapter's record of applied migrations, left out of the schema: the one its own tool keeps,
   * when one applies its migrations, or else `schema_migrations`, which the command sets.
   */
  migrationsTable?: string;
  /** The database's entry as the config has it. */
  entry: Record<string, unknown>;
  /**
   * The file that declares it, when it isn't the config's own: the adapter's config file that its
   * entry in `arbor.jsonc` names (#306).
   */
  configFile?: string;
}

/**
 * The databases a project's `arbor.jsonc` names, each with its entry as the file has it
 * (its `adapter` included), and the file and its folder.
 */
export interface ProjectDatabases {
  file: string;
  dir: string;
  /** Each database's entry, by binding, in the file's order. */
  databases: Readonly<Record<string, Record<string, unknown>>>;
}

/**
 * A project's config: the file, its folder, and its databases, or why it can't be read. A
 * database's own `configFile`, when it has one, is its file in place of this one.
 */
export type ConfigResult =
  | {
      ok: true;
      file: string;
      dir: string;
      databases: DatabaseConfig[];
      /** For a person, such as databases the adapter's own config has that the file doesn't name. */
      notes?: string[];
    }
  | { ok: false; error: string };

/** A default the generated spec carries: a literal value, or a date. */
export type Default = { literal: unknown } | { date: string };

/** One attribute as the generated schema declares it, the shape `Model.define({...})` takes. */
export interface Spec {
  type: AttributeType;
  null?: false;
  column?: string;
  default?: Default;
  /** How a datetime is kept as a Unix time, by its database's `datetimeStorage` (#915). */
  storage?: EpochStorage;
  /** A key made in code by the Model's `generateId` (#99). */
  generateId?: true;
  /** A decimal's digits in all, from `NUMERIC(10, 2)` (#398). */
  precision?: number;
  /** A decimal's digits after the point, from `NUMERIC(10, 2)` (#398). */
  scale?: number;
  /** A generated enum's names, which the database restricts the column to (#64). */
  enum?: readonly string[];
  /** `false` on a generated enum: its scopes wait for the Model's override (#64). */
  scopes?: false;
  /** `false` on a generated enum: its record methods wait for the Model's override (#64). */
  instanceMethods?: false;
}

/** One table, ready to generate: its attributes in column order. */
export interface GeneratedTable {
  name: string;
  /** The `const` it's exported as in the generated file. */
  exportName: string;
  /** Its primary key's attribute, or a composite key's, in order (#650). */
  primaryKey: PrimaryKey;
  attributes: Record<string, Spec>;
  /** Its key column's type, as the database declares it (`uuid`), when the adapter reads one. */
  keyType?: string;
}

/**
 * An index a table has, read so a command can tell whether one it wants is there (#749); the
 * generated schema leaves indexes out.
 */
export interface TableIndex {
  name: string;
  /** Its columns, in the index's order. */
  columns: readonly string[];
  unique: boolean;
}

/** Each table's indexes, by the table's name. */
export type TableIndexes = Readonly<Record<string, readonly TableIndex[]>>;

/** A database's tables, as an adapter's reader converts them, with notes for a person, or why they can't be. */
export type TablesResult =
  | {
      ok: true;
      tables: GeneratedTable[];
      indexes: TableIndexes;
      notes: string[];
      textDates: string[];
    }
  | { ok: false; errors: string[] };

/**
 * A local database's tables, with notes for a person, and the migrations it has applied, as it
 * records them, in the order applied; or why they can't be read, with the migrations applied when
 * those could be read.
 */
export type SchemaResult =
  | {
      ok: true;
      tables: GeneratedTable[];
      indexes: TableIndexes;
      notes: string[];
      textDates: string[];
      applied: string[];
    }
  | { ok: false; errors: string[]; applied?: string[] };

/** What `g model` and `g migration` ask an adapter for: a migration's SQL. */
export interface MigrationChange {
  /** The migration's name, which says what it does (`CreateProducts`, `AddSkuToProducts`, …). */
  name: string;
  /**
   * The table it acts on, where that isn't its name's plural, such as a table Better Auth's
   * options name (`user_custom`). `arbor g`'s syntax gives none.
   */
  table?: string;
  columns: readonly ColumnArg[];
  /**
   * Each existing table's key column's type, as its adapter declares it (`INTEGER`, `uuid`), for
   * the columns that reference it.
   */
  keys: ReadonlyMap<string, string>;
  /**
   * Indexes on several columns, by their names in snake_case, each named as the generators name
   * an index (`index_memberships_on_team_id_and_user_id`). `arbor g`'s syntax gives none.
   */
  indexes?: readonly { columns: readonly string[]; unique: boolean }[];
  /**
   * `--id integer`, and `--no-timestamps` as `timestamps: false`. `textId` gives a new table a
   * text key made elsewhere and compared with regard to case, such as Better Auth's IDs; `arbor
   * g`'s syntax gives none. `primaryKey` is the columns `--primary-key` names, in order, each
   * one of `columns`, in place of an `id` (#650).
   */
  options: {
    integerId?: boolean;
    textId?: boolean;
    timestamps?: boolean;
    primaryKey?: readonly string[];
  };
  /**
   * How the database keeps its datetimes, from its entry's `datetimeStorage` (#915): a datetime
   * column and the timestamps are written as that Unix time's type. ISO text when absent.
   */
  datetimeStorage?: EpochStorage;
}

/** A migration's SQL, or why it can't be written. */
export type MigrationResult =
  /** `notes` say what was guessed, such as the key type of a table the migrations don't make yet. */
  { ok: true; sql: string; notes?: string[] } | { ok: false; error: string };

/** The database a command acts on, and the config file that declares it. */
export interface ChosenDatabase {
  binding: string;
  /** Its entry, as the config has it. */
  entry: Record<string, unknown>;
  configFile: string;
  /** Its migrations folder, as an absolute path. */
  migrationsDir: string;
  /** The pattern its migrations in folders are found by, relative to its config file's folder. */
  migrationsPattern?: string;
  /** Its record of applied migrations: the adapter's own, or `schema_migrations`. */
  migrationsTable: string;
}

/** A remote database, named for a person to confirm before anything reaches it. */
export interface RemoteTarget {
  /** What the person types to confirm: its name. */
  name: string;
  /** "Remote database DB (shop, id 1a2b)". */
  description: string;
  /** A line more, when the remote database isn't the one a person would expect. */
  note?: string;
}

/** An open database for the console, what to tell the person about it, and how to close it. */
export interface OpenBinding {
  /** What the project's `connect` takes, as a Worker's `env` holds it. */
  binding: unknown;
  /** What else the project's `connect` takes for it, such as the app's driver. */
  connectOptions?: Record<string, unknown>;
  /**
   * What the binding's environment variable holds while the console runs (a path, a connection
   * string), when Models read it from `process.env`: so their statics use this database, not
   * another the variable names.
   */
  variable?: string;
  description: string;
  /** Lines to say after its description, such as how long a sandbox's copy took to make. */
  notes?: string[];
  dispose: () => Promise<void>;
}

/** A file to keep out of git: its path from the project's folder, and the `.gitignore` line that does. */
export interface IgnoredFile {
  path: string;
  line: string;
}

/**
 * The databases `init` writes for an adapter, as `arbor.jsonc` entries (its `adapter` is
 * added), and notes for a person; or why it can't write them; or undefined when nothing in the
 * project points to this adapter and `--adapter` didn't name it.
 */
export type InitResult =
  | {
      databases: Record<string, Record<string, unknown>>;
      /** Notes for a person about a database, such as a guess it holds, by its binding. */
      notes?: Record<string, string | readonly string[]>;
      /**
       * A file a database keeps in the project's folder, by its binding: its path there, and the
       * line `init` adds to `.gitignore` when nothing in it ignores the file already.
       */
      gitignore?: Record<string, IgnoredFile>;
    }
  | string
  | undefined;

/** Where `migrate` writes what the adapter's own tool prints. */
export interface MigrateOutput {
  output: (text: string) => void;
}

/** An adapter's plugin for the `arbor` command, which ships with the command (ADR-0019). */
export interface CliAdapter {
  /** The name a database's `adapter` takes, which a generated schema imports its factory by. */
  readonly name: string;
  /**
   * The config setting a database's `migrationsPattern` comes from, as a person writes it in the
   * config; none when the adapter reads no pattern, and migrations in folders go unread.
   */
  readonly patternSetting?: string;
  /**
   * Whether its databases' entries may set `datetimeStorage` (#915), where a datetime has no
   * column type of its own; an entry that sets it on any other adapter is refused.
   */
  readonly readsDatetimeStorage?: true;
  /** Why this Node can't run the plugin, if it can't; the command refuses before it starts. */
  unsupported?(): string | undefined;
  /**
   * The entries `init` writes, from what's in `dir` (the folder `arbor.jsonc` goes in),
   * such as another tool's config. Undefined when nothing there points to this adapter, unless
   * `--adapter` `named` it as an adapter the file doesn't use yet, when it writes what it can (a
   * guess included).
   */
  init(dir: string, named: boolean): InitResult;
  /**
   * The project's databases, from the entries its `arbor.jsonc` has for this adapter (and
   * the adapter's own config, if it reads one), or why they can't be read.
   */
  databases(project: ProjectDatabases): ConfigResult;
  /**
   * The tables of the database's local copy, which `migrate` migrates, and the migrations it has
   * applied; never the remote database. Or why it can't be read: it's missing or unreachable.
   */
  readSchema(cwd: string, chosen: ChosenDatabase): Promise<SchemaResult>;
  /** A migration's SQL; the command names its file. */
  migration(change: MigrationChange): MigrationResult;
  /**
   * What a generated schema's factory takes besides its binding, from the database's entry:
   * `{ driver: "better-sqlite3" }`. None when the adapter's factory takes only its binding.
   */
  factorySettings?(entry: Record<string, unknown>): Record<string, string>;
  /**
   * The remote database `chosen` names, or why it has none: the one the console opens, the one
   * `migrate` applies migrations to, or the one a console sandbox copies (#107), which needn't be the
   * same (a preview database, say).
   */
  remote(chosen: ChosenDatabase, use: "open" | "migrate" | "sandbox"): RemoteTarget | string;
  /**
   * The folder for the command's own local files, such as the console's history: one the
   * project's tools already keep out of version control.
   */
  stateFolder(chosen: ChosenDatabase): string;
  /**
   * Opens the database for the console: the local one, or with `remote`, the real one. With
   * `sandbox`, a copy of it that is discarded when it's disposed, or why the adapter can't make one.
   */
  open(
    cwd: string,
    chosen: ChosenDatabase,
    options: { remote: boolean; sandbox: boolean },
  ): Promise<OpenBinding | string>;
  /**
   * Applies the pending migrations, locally or with `remote` to the real database, or with `mode`
   * "mark" records them as applied without running them (#903); the exit code.
   */
  migrate(
    cwd: string,
    chosen: ChosenDatabase,
    options: { remote: boolean; mode: RunMode },
    io: MigrateOutput,
  ): Promise<number>;
}
