// `arbor g model` and `g migration`: plans and writes a migration and a Model, which `arbor migrate` then applies.
import { dirname, join, relative, resolve } from "node:path";
import {
  apply,
  printed,
  printing,
  written,
  type FileToWrite,
  type Plan,
  type Print,
} from "../plan.ts";
import { importPath, shown, slashed } from "../project/paths.ts";
import { classify } from "../project/names.ts";
import {
  readProject,
  withLocalSchemas,
  type DatabaseSnapshot,
  type ProjectSnapshot,
} from "../project/snapshot.ts";
import { defaultModels, isOneModelsFile } from "../project/targets.ts";
import { chooseDatabase, loadForCommand } from "../project/databases.ts";
import type { GeneratedTable } from "../adapter.ts";
import { baseWrites, schemaRefusal } from "../schema/writes.ts";
import { parseColumns, type ColumnArg } from "./columns.ts";
import { appendModel, modelFileName, modelSource, type ModelToWrite } from "./model-file.ts";
import { migrationFileName } from "./migration-file.ts";
import { migrationNameError, modelName, tableize } from "./names.ts";

export interface GenerateOptions {
  /** The project's folder; the current one by default. */
  cwd?: string;
  /** The project's config file, in place of its `arbor.jsonc`. */
  config?: string;
  /** The database to generate for, by its binding; the config's first by default. */
  database?: string;
  kind: "model" | "migration";
  /** The Model's class name, or the migration's name. */
  name: string;
  columns: readonly string[];
  /** `--id integer`: a key the database generates, in place of a `TEXT` key made in code. */
  integerId?: boolean;
  /** `--no-timestamps` sets this false. */
  timestamps?: boolean;
  /** Where Model files go (`src/models`), or one file they're all appended to (`src/models.ts`). */
  models?: string;
  /** The schema file `migrate` regenerates (or, with several databases, the folder), as for `schema`. */
  out?: string;
}

/** What's being generated, once the database and the columns are known. */
interface Request {
  project: ProjectSnapshot;
  db: DatabaseSnapshot;
  options: GenerateOptions;
  columns: readonly ColumnArg[];
  /** The Model's class, for `g model`. */
  className?: string;
}

/** Everything a generator writes, once it's all been checked. */
interface Checked {
  db: DatabaseSnapshot;
  migration: FileToWrite;
  model?: FileToWrite;
  notes: string[];
}

/** A refusal: these errors, then "Wrote nothing". */
function refused(...errors: string[]): Plan {
  return printing([...errors, "Wrote nothing"], 1);
}

/**
 * A refusal for a problem with the project itself (its config, or a database to choose), where
 * "Wrote nothing" would say nothing useful.
 */
function unusable(error: string): Plan {
  return printing([error], 1);
}

/** Whether a step's result is a refusal, rather than what it checked. */
function isPlan(value: object): value is Plan {
  return "steps" in value;
}

/** The database to generate for: the one `--database` names, or else the config's first. */
function databaseFor(
  project: ProjectSnapshot,
  options: GenerateOptions,
): DatabaseSnapshot | string {
  const chosen = chooseDatabase(
    project.databases.map((db) => db.target.database),
    options.database,
  );
  if (typeof chosen === "string") return chosen;
  // Safe: `chosen` is one of these snapshots' own `target.database` objects, returned as it was.
  return project.databases.find((db) => db.target.database === chosen)!;
}

/** Only migrations a database's pattern matches are applied, so refuse any other file. */
function patternRefusal({ project, db }: Request, path: string): string | undefined {
  const { target } = db;
  const pattern = target.database.migrationsPattern;
  const relativePath = slashed(relative(target.configDir, path));
  if (
    pattern === undefined ||
    process.getBuiltinModule("node:path").matchesGlob(relativePath, pattern)
  ) {
    return undefined;
  }
  return (
    `${shown(project.cwd, path)} wouldn't match ${target.adapter.patternSetting ?? "the pattern"} ` +
    `(${pattern}) in ${shown(project.cwd, target.configFile)}, so it wouldn't be applied; write ` +
    "the migration with your migration tool instead"
  );
}

/**
 * Each table's key column's type, for the columns that reference it: as the adapter read it, or
 * else by its attribute's type.
 */
function keyTypesOf(tables: readonly GeneratedTable[]): Map<string, string> {
  return new Map(
    tables.map((table) => {
      const spec = table.attributes[table.primaryKey]!;
      return [table.name, table.keyType ?? (spec.type === "integer" ? "INTEGER" : "TEXT")];
    }),
  );
}

/** Where `g model` writes a Model: its own file, or the one file Models are appended to. */
function modelPathOf(cwd: string, options: GenerateOptions, className: string): string {
  const models = options.models ?? defaultModels;
  return resolve(cwd, models, isOneModelsFile(models) ? "" : modelFileName(className));
}

/** The Model `g model` writes, and where (its own file, or appended to one); or why it can't. */
function modelFile(request: Request): FileToWrite | Plan {
  const { project, db, options, columns } = request;
  const { cwd } = project;
  const { target } = db;
  const className = request.className!;
  const separateFiles = !isOneModelsFile(options.models ?? defaultModels);
  const path = modelPathOf(cwd, options, className);
  const model: ModelToWrite = {
    className,
    table: tableize(className),
    associations: columns
      .filter((column) => column.type === "references")
      .map((column) => ({ name: column.association!, className: classify(column.association!) })),
    base: {
      className: target.base.className,
      importPath: importPath(dirname(path), target.base.path),
    },
  };
  const existing = project.files.get(path);
  if (existing === undefined) return { path, source: modelSource(model, { separateFiles }) };
  if (separateFiles) return refused(`${shown(cwd, path)} already exists`);
  if (new RegExp(`^export class ${className}\\b`, "m").test(existing)) {
    return refused(`${shown(cwd, path)} already has ${className}`);
  }
  const appended = appendModel(existing, model);
  return appended.ok
    ? { path, source: appended.source }
    : refused(`${shown(cwd, path)}: ${appended.error}`);
}

/**
 * Each table's key type, from the local database when it could be read; none otherwise, and the
 * adapter guesses the key type of a table a column references, saying so.
 */
function keyTypes({ db }: Request): Map<string, string> {
  return db.local?.ok === true ? keyTypesOf(db.local.tables) : new Map();
}

/** The migration: its SQL from the adapter, in a file named after the others; or why it was refused. */
function plannedMigration(request: Request): { migration: FileToWrite; notes: string[] } | Plan {
  const { db, options, columns } = request;
  const { target } = db;
  const stem =
    request.className === undefined ? options.name : `create_${tableize(request.className)}`;
  const keys = keyTypes(request);
  const result = target.adapter.migration({ name: stem, columns, keys, options });
  if (!result.ok) return refused(result.error);
  const existing = (db.migrations ?? []).map((each) => each.name);
  const name = migrationFileName(existing, stem, new Date());
  const migration = { path: join(target.migrationsDir, name), source: result.sql };
  return { migration, notes: result.notes ?? [] };
}

/** The request: the database, the columns and the names, each checked. */
function requestFor(
  project: ProjectSnapshot,
  options: GenerateOptions,
): (Request & { notes: string[] }) | Plan {
  const db = databaseFor(project, options);
  if (typeof db === "string") return unusable(db);
  // Checked first, so a generator never plans a migration whose schema `migrate` can't write.
  const refusal = schemaRefusal(project.cwd, db);
  if (refusal !== undefined) return refused(refusal);
  const parsed = parseColumns(options.columns);
  if (!parsed.ok) return refused(...parsed.errors);
  const request = { project, db, options, columns: parsed.columns, notes: [] as string[] };
  if (options.kind === "migration") {
    const error = migrationNameError(options.name);
    return error === undefined ? request : refused(error);
  }
  const model = modelName(options.name);
  if (!model.ok) return refused(model.error);
  if (model.note !== undefined) request.notes.push(model.note);
  return { ...request, className: model.className };
}

/** Checks everything a generator would write, before anything is written. */
function checkedFor(project: ProjectSnapshot, options: GenerateOptions): Checked | Plan {
  const request = requestFor(project, options);
  if (isPlan(request)) return request;
  const model = request.className === undefined ? undefined : modelFile(request);
  if (model !== undefined && isPlan(model)) return model;
  const planned = plannedMigration(request);
  if (isPlan(planned)) return planned;
  const refusal = patternRefusal(request, planned.migration.path);
  if (refusal !== undefined) return unusable(refusal);
  const { db } = request;
  return { db, migration: planned.migration, model, notes: [...request.notes, ...planned.notes] };
}

/** A path as a shell reads it: quoted when it holds anything but plain path characters. */
const shellWord = (path: string) =>
  /^[\w./@:+-]+$/.test(path) ? path : `'${path.replaceAll("'", "'\\''")}'`;

/** `arbor migrate`, with the flags of this run that say where the schema and its Models are. */
function migrateCommand({ config, out, models }: GenerateOptions): string {
  const flags = Object.entries({ config, out, models }).filter(([, value]) => value !== undefined);
  const words = flags.map(([flag, value]) => `--${flag} ${shellWord(value!)}`);
  return ["npx arbor migrate", ...words].join(" ");
}

/**
 * What `g model` or `g migration` writes and prints for a project: a migration (and a Model, with
 * the base class it imports when that's missing), then that `arbor migrate` applies it and writes
 * the schema.
 */
export function planGenerate(project: ProjectSnapshot, options: GenerateOptions): Plan {
  const checked = checkedFor(project, options);
  if (isPlan(checked)) return checked;
  const { db, migration, model, notes } = checked;
  const { cwd } = project;
  const own = model === undefined ? [migration] : [migration, model];
  const out = shown(cwd, db.target.out);
  return {
    steps: [
      ...own.map((file) => written(file, `Wrote ${shown(cwd, file.path)}`)),
      ...(model === undefined ? [] : baseWrites(cwd, db)),
      ...notes.map((note) => printed(`Note: ${note}`)),
      printed(`Next: ${migrateCommand(options)}, which applies it and writes ${out}`),
    ],
    code: 0,
  };
}

/**
 * `arbor g model` and `g migration` (#66, #70): write a migration (and a Model), for `arbor
 * migrate` to apply, which writes the schema. A column that references a table reads its key's
 * type from the local database. Resolves to the exit code.
 */
export async function runGenerate(options: GenerateOptions, print: Print): Promise<number> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const { config, models, out } = options;
  const loaded = await loadForCommand(cwd, options, print);
  if (loaded === undefined) return 1;
  const model = options.kind === "model" ? modelName(options.name) : undefined;
  const files = model?.ok === true ? [modelPathOf(cwd, options, model.className)] : [];
  const read = readProject(loaded, cwd, { config, models, out }, files);
  if (typeof read === "string") {
    print(read);
    return 1;
  }
  // Only a reference needs a table's key type, which the local database has.
  const parsed = parseColumns(options.columns);
  const references = parsed.ok && parsed.columns.some((column) => column.type === "references");
  const project = references ? await withLocalSchemas(read) : read;
  return apply(planGenerate(project, options), cwd, print);
}
