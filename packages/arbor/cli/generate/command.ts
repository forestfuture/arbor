// `arbor g model` and `g migration`: plans and writes a migration and a Model, which `arbor migrate` then applies.
import { dirname, join, resolve } from "node:path";
import {
  apply,
  printed,
  printing,
  written,
  type FileToWrite,
  type Plan,
  type Print,
} from "../plan.ts";
import { importPath, shown } from "../project/paths.ts";
import { classify } from "../project/names.ts";
import {
  readProject,
  withLocalSchemas,
  type DatabaseSnapshot,
  type ProjectSnapshot,
} from "../project/snapshot.ts";
import { defaultModels, isOneModelsFile } from "../project/targets.ts";
import { chooseDatabase, loadForCommand } from "../project/databases.ts";
import { compositeKeyColumns, keyTypesOf } from "../schema/tables.ts";
import { baseWrites, schemaRefusal } from "../schema/writes.ts";
import { underscore } from "../../src/naming.ts";
import { parseColumns, type ColumnArg } from "./columns.ts";
import { compositeKeyOf } from "./composite-key.ts";
import { appendModel, modelFileName, modelSource, type ModelToWrite } from "./model-file.ts";
import { migrationFileName, patternRefusal } from "./migration-file.ts";
import { migrationPlan } from "./migration-plan.ts";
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
  /** `--primary-key shop_id,id`: the columns that make the table's key together (#650). */
  primaryKey?: string;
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
  /** The columns `--primary-key` names, in order. */
  primaryKey?: readonly string[];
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

/** Why a reference can't be made: its table's key is several columns (#650), which one can't reference. */
function compositeReferenceRefusal(
  { db, options, columns }: Request,
  migration: string,
): string | undefined {
  if (db.local?.ok !== true || migrationPlan(migration).kind === "remove") return undefined;
  const composite = new Map(
    db.local.tables.flatMap((table) =>
      typeof table.primaryKey === "string" ? [] : [[table.name, compositeKeyColumns(table)]],
    ),
  );
  const reference = columns.find(({ references = "" }) => composite.has(references));
  if (reference === undefined) return undefined;
  const { association, references } = reference;
  return `${underscore(association!)}:references: the primary key of ${references} is several columns (${composite.get(references!)!.join(", ")}), which one column can't reference; give ${options.name} each as a column of its own`;
}

/** The migration: its SQL from the adapter, in a file named after the others; or why it was refused. */
function plannedMigration(request: Request): { migration: FileToWrite; notes: string[] } | Plan {
  const { db, options, columns, primaryKey } = request;
  const { target } = db;
  const stem =
    request.className === undefined ? options.name : `create_${tableize(request.className)}`;
  const keys = keyTypes(request);
  const refusal = compositeReferenceRefusal(request, stem);
  if (refusal !== undefined) return refused(refusal);
  const { datetimeStorage } = target;
  const { integerId, timestamps } = options;
  const change = {
    name: stem,
    columns,
    keys,
    options: { integerId, timestamps, ...(primaryKey !== undefined && { primaryKey }) },
    ...(datetimeStorage !== undefined && { datetimeStorage }),
  };
  const result = target.adapter.migration(change);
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
  const named = namedRequest(request);
  if (isPlan(named) || options.primaryKey === undefined) return named;
  const key = compositeKeyOf(options.primaryKey, {
    columns: parsed.columns,
    table: newTable(named),
    hasId: options.integerId === true,
    name: options.name,
  });
  return key.ok ? { ...named, primaryKey: key.columns } : refused(key.error);
}

/** The request with its Model's class, or its migration's name checked. */
function namedRequest<R extends Request & { notes: string[] }>(request: R): R | Plan {
  const { options, notes } = request;
  if (options.kind === "migration") {
    const error = migrationNameError(options.name);
    return error === undefined ? request : refused(error);
  }
  const model = modelName(options.name);
  if (!model.ok) return refused(model.error);
  if (model.note !== undefined) notes.push(model.note);
  return { ...request, className: model.className };
}

/** The table a generator creates, or undefined for a migration that changes one. */
function newTable({ className, options }: Request): string | undefined {
  if (className !== undefined) return tableize(className);
  const plan = migrationPlan(options.name);
  return plan.kind === "create" ? plan.table : undefined;
}

/** Checks everything a generator would write, before anything is written. */
function checkedFor(project: ProjectSnapshot, options: GenerateOptions): Checked | Plan {
  const request = requestFor(project, options);
  if (isPlan(request)) return request;
  const model = request.className === undefined ? undefined : modelFile(request);
  if (model !== undefined && isPlan(model)) return model;
  const planned = plannedMigration(request);
  if (isPlan(planned)) return planned;
  const refusal = patternRefusal(request.project.cwd, request.db.target, planned.migration.path);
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
