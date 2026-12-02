// After a local `arbor migrate`, writes the schema of each database it applied a migration to, as `arbor schema` does, or with `--check` checks each one's.
import { apply, type Print } from "../plan.ts";
import type { LoadedProject } from "../project/databases.ts";
import {
  readProject,
  withLocalSchemas,
  type DatabaseSnapshot,
  type ProjectSnapshot,
} from "../project/snapshot.ts";
import type { ProjectOptions } from "../project/targets.ts";
import { planSchema } from "../schema/command.ts";
import { withModels } from "../schema/models.ts";

/** The migrations each database had applied before migrating, by its binding. */
export type AppliedBefore = ReadonlyMap<string, readonly string[]>;

const bindingOf = (db: DatabaseSnapshot) => db.target.database.binding;
const appliedOf = (db: DatabaseSnapshot) => (db.local?.ok === true ? db.local.applied : []);

/** Whether a database has applied a migration since `before`. */
const hasAppliedSince = (db: DatabaseSnapshot, before: AppliedBefore) =>
  appliedOf(db).some((name) => !(before.get(bindingOf(db)) ?? []).includes(name));

/** The project with only these databases, each with its local database read; or why it can't be read. */
async function readBindings(
  loaded: LoadedProject,
  options: ProjectOptions & { cwd: string },
  bindings: readonly string[],
): Promise<ProjectSnapshot | string> {
  const project = readProject(loaded, options.cwd, options);
  if (typeof project === "string") return project;
  const databases = project.databases.filter((db) => bindings.includes(bindingOf(db)));
  return withLocalSchemas({ ...project, databases });
}

/**
 * The migrations each of these databases has applied, read before migrating them; none for one
 * whose local database isn't there yet. Or why the project can't be read.
 */
export async function appliedBefore(
  loaded: LoadedProject,
  options: ProjectOptions & { cwd: string },
  bindings: readonly string[],
): Promise<AppliedBefore | string> {
  const project = await readBindings(loaded, options, bindings);
  if (typeof project === "string") return project;
  return new Map(project.databases.map((db) => [bindingOf(db), appliedOf(db)]));
}

/**
 * Writes the schema of each of these databases that has applied a migration since `before`, as
 * `arbor schema` does, with the Models built on it, and says why for one it can't read; or with
 * `check`, checks every one's, as `arbor schema --check` does. Resolves to the exit code.
 */
export async function writeMigratedSchemas(
  loaded: LoadedProject,
  options: ProjectOptions & { cwd: string; check?: boolean },
  before: AppliedBefore,
  print: Print,
): Promise<number> {
  const project = await readBindings(loaded, options, [...before.keys()]);
  if (typeof project === "string") {
    print(project);
    return 1;
  }
  const check = options.check === true;
  // One that can't be read now goes too, to say why: what was applied may be what broke it.
  const changed = project.databases.filter(
    (db) => check || db.local?.ok !== true || hasAppliedSince(db, before),
  );
  if (changed.length === 0) return 0;
  const withChanged = await withModels(
    { ...project, databases: changed },
    { models: options.models, check },
  );
  return apply(planSchema(withChanged, check), options.cwd, print);
}
