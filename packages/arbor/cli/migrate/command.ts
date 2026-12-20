// `arbor migrate`: applies each database's pending migrations through its adapter, or the one `--database` names, locally or remotely (#278, #313), or with `--mark-applied` records them without running them (#903), then locally writes the schema of each that applied or marked one.
import type { Readable, Writable } from "node:stream";
import { WriteStream } from "node:tty";
import type { RemoteTarget } from "../adapter.ts";
import { confirmRemote } from "../console/confirm.ts";
import {
  chosenDatabase,
  everyDatabase,
  loadForCommand,
  type Chosen,
  type LoadedProject,
} from "../project/databases.ts";
import type { RunMode } from "../project/migration-runner.ts";
import type { ProjectOptions } from "../project/targets.ts";
import { appliedBefore, writeMigratedSchemas } from "./schema.ts";

export interface MigrateOptions extends Omit<ProjectOptions, "migrations"> {
  /** The project's folder; the current one by default. */
  cwd?: string;
  /** The one database to migrate; every one by default. */
  database?: string;
  /** The real database, after its name is typed, instead of the local one. */
  remote?: boolean;
  /** Check each schema instead of writing it, once migrated: 1 when one is out of date (for CI). */
  check?: boolean;
  /** Don't ask first (with `remote`). */
  yes?: boolean;
  /** Record the pending migrations as applied without running them (#903). */
  markApplied?: boolean;
}

/** Where `migrate` asks, and what it prints. */
export interface MigrateTerminal {
  input: Readable;
  output: Writable;
  /** Whether a person is there to type a database's name. */
  terminal: boolean;
}

const standardIo = (): MigrateTerminal => ({
  input: process.stdin,
  output: process.stdout,
  terminal: process.stdin.isTTY === true && process.stdout instanceof WriteStream,
});

/** Whether the run applies the pending migrations, or only marks them as applied. */
const modeOf = (options: MigrateOptions): RunMode =>
  options.markApplied === true ? "mark" : "apply";

/** What confirming a remote run says it does, and what's said when it isn't confirmed. */
const asked = {
  apply: {
    consequence: "Its pending migrations are applied to it, and can't be undone from here.",
    declined: "Not migrated.",
  },
  mark: {
    consequence: "Its pending migrations are recorded as applied, without running them.",
    declined: "Not marked.",
  },
};

/** Whether the real database may be migrated: `--yes`, or its name typed on a terminal. */
async function allowed(
  target: RemoteTarget,
  options: MigrateOptions,
  io: MigrateTerminal,
): Promise<string | undefined> {
  if (options.yes === true) return undefined;
  if (!io.terminal)
    return "Migrating a remote database asks you to confirm it: run this on a terminal, or add --yes";
  const { consequence, declined } = asked[modeOf(options)];
  const { confirmed, release } = await confirmRemote({
    input: io.input,
    output: io.output,
    target,
    consequence,
  });
  await release();
  return confirmed ? undefined : declined;
}

/**
 * The databases to migrate: the one `--database` names, or else every one; but never one set to
 * `"migrate": false`. Or why there isn't one.
 */
function databasesFor(project: LoadedProject, options: MigrateOptions): Chosen[] | string {
  if (options.database === undefined) return everyDatabase(project).filter((each) => each.migrates);
  const found = chosenDatabase(project, options);
  if (typeof found === "string") return found;
  if (!found.migrates) return `${found.chosen.binding} is set not to migrate ("migrate": false)`;
  return [found];
}

/** Each database's remote target, as its adapter names it; or why one can't be reached. */
function remoteTargets(databases: readonly Chosen[]): RemoteTarget[] | string {
  const targets: RemoteTarget[] = [];
  for (const { adapter, chosen } of databases) {
    const target = adapter.remote(chosen, "migrate");
    if (typeof target === "string") return target;
    targets.push(target);
  }
  return targets;
}

/**
 * Why the databases may not be migrated remotely: one that can't be reached, before anything is
 * asked; or, unless `--yes`, a name not typed, each asked in turn before any is migrated.
 */
async function remoteRefusal(
  databases: readonly Chosen[],
  options: MigrateOptions,
  io: MigrateTerminal,
): Promise<string | undefined> {
  const targets = remoteTargets(databases);
  if (typeof targets === "string") return targets;
  for (const target of targets) {
    const refusal = await allowed(target, options, io);
    if (refusal !== undefined) return refusal;
  }
  return undefined;
}

/**
 * Migrates each database in turn, stopping at the first that fails: its code, or 0, and the
 * databases migrated.
 */
async function migrateEach(
  cwd: string,
  databases: readonly Chosen[],
  run: { remote: boolean; mode: RunMode },
  io: MigrateTerminal,
): Promise<{ code: number; migrated: string[] }> {
  const output = { output: (text: string) => io.output.write(text) };
  const migrated: string[] = [];
  for (const { adapter, chosen } of databases) {
    const code = await adapter.migrate(cwd, chosen, run, output);
    if (code !== 0) return { code, migrated };
    migrated.push(chosen.binding);
  }
  return { code: 0, migrated };
}

/**
 * Migrates the local databases, then writes the schema of each one that applied a migration (or,
 * with `check`, checks each one's): the first failing code, the schema's, or 0.
 */
async function migrateLocally(
  project: LoadedProject,
  options: MigrateOptions & { cwd: string },
  databases: readonly Chosen[],
  { io, print }: { io: MigrateTerminal; print: (line: string) => void },
): Promise<number> {
  const bindings = databases.map(({ chosen }) => chosen.binding);
  const before = await appliedBefore(project, options, bindings);
  if (typeof before === "string") return refused(before, print);
  const run = { remote: false, mode: modeOf(options) };
  const { code, migrated } = await migrateEach(options.cwd, databases, run, io);
  const ran = new Map([...before].filter(([binding]) => migrated.includes(binding)));
  const written = await writeMigratedSchemas(project, options, ran, print);
  return code === 0 ? written : code;
}

/** Prints why `migrate` won't go on: exit code 1. */
function refused(why: string, print: (line: string) => void): number {
  print(why);
  return 1;
}

/**
 * `arbor migrate`: resolves to the exit code, the first failing adapter's when one fails. Locally,
 * it then writes the schema of each database it applied a migration to, or with `check`, checks
 * every one it migrated.
 */
export async function runMigrate(
  options: MigrateOptions,
  print: (line: string) => void,
  io: MigrateTerminal = standardIo(),
): Promise<number> {
  const cwd = options.cwd ?? process.cwd();
  if (options.check === true && options.remote === true) {
    return refused("--check only goes with a local migrate, not --remote", print);
  }
  const project = await loadForCommand(cwd, options, print);
  if (project === undefined) return 1;
  const databases = databasesFor(project, options);
  if (typeof databases === "string") return refused(databases, print);
  if (databases.length === 0) {
    print('No database to migrate: each is set not to ("migrate": false)');
    return 0;
  }
  if (options.remote !== true) {
    return migrateLocally(project, { ...options, cwd }, databases, { io, print });
  }
  const refusal = await remoteRefusal(databases, options, io);
  if (refusal !== undefined) return refused(refusal, print);
  return (await migrateEach(cwd, databases, { remote: true, mode: modeOf(options) }, io)).code;
}
