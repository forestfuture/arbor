// `arbor console`: opens the project's database, local or remote, or a sandbox's copy of it (#107), with its Models, and runs a REPL or one piece of code (#104, #105).
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { WriteStream } from "node:tty";
import type { ChosenDatabase, CliAdapter, OpenBinding } from "../adapter.ts";
import { adapterEntry } from "../project/adapters.ts";
import { chosenDatabase, loadForCommand, type LoadedProject } from "../project/databases.ts";
import { consoleCommands } from "./commands.ts";
import { confirmRemote } from "./confirm.ts";
import { loadProject, type ConsoleProject } from "./project.ts";
import { runScript } from "./script.ts";
import { startSession, type SessionOptions } from "./session.ts";

export interface ConsoleOptions {
  /** The project's folder; the current one by default. */
  cwd?: string;
  /** The project's config file, in place of its `arbor.jsonc`. */
  config?: string;
  /** The database to open, by its binding; the config's first by default. */
  database?: string;
  /** Where the Models are: a folder or one file (`src/models`). */
  models?: string;
  /** Keep what is typed on a terminal in the history file; on, unless remote, by default. */
  history?: boolean;
  /** Open the project's real database instead of the local one, after asking. */
  remote?: boolean;
  /** Open a copy of the database, discarded when the console closes (#107). */
  sandbox?: boolean;
  /** With `remote`: don't ask first, which is also how to open it without a terminal. */
  yes?: boolean;
  /** Print each statement as it runs, to begin with; `.verbose` turns it on and off. */
  verbose?: boolean;
  /**
   * Run this code and exit, instead of opening a session: its result goes to the output, and
   * everything else the console says (the database, the SQL, a failure) goes to the error stream.
   */
  eval?: string;
}

/** The two ends of the console, and whether they are a terminal (colors, line editing, history). */
export interface ConsoleIo {
  input: Readable;
  output: Writable;
  /** Where a script's diagnostics go: the process's stderr by default. */
  error?: Writable;
  terminal?: boolean;
}

/** Where the console reads and writes: the person's terminal. */
export function standardIo(): ConsoleIo {
  // Both: a pipe on either end means no person is there to answer for what a console may change.
  const terminal = process.stdin.isTTY === true && process.stdout.isTTY === true;
  return { input: process.stdin, output: process.stdout, error: process.stderr, terminal };
}

/**
 * Where the history is kept: in the adapter's folder for local files, which the project already
 * ignores. A remote session has a file of its own, so a line typed against the real database is
 * never offered, with the up arrow, to a local session (or the other way round).
 */
function historyFileFor(stateFolder: string, remote: boolean): string {
  return join(stateFolder, `arbor-history${remote ? "-remote" : ""}`);
}

/** Says why the console can't open; 1. */
function refused(print: (line: string) => void, problem: string): number {
  print(problem);
  return 1;
}

/**
 * Which database a line runs on: red on a terminal for the real database, so a session there can't
 * be taken for a local one; `sandbox` for a copy, whichever database it copied (#107).
 */
function promptFor(remote: boolean, sandbox: boolean, terminal: boolean): string {
  if (sandbox) return remote ? "remote sandbox> " : "sandbox> ";
  const prompt = remote ? "remote> " : "local> ";
  return remote && terminal ? `\u001b[31m${prompt}\u001b[39m` : prompt;
}

/** Whether the console opens a sandbox's copy of the database rather than the database (#107). */
const isSandbox = (options: ConsoleOptions) => options.sandbox === true;

/** What a remote sandbox does to the real database, for the person to read before typing its name. */
const sandboxConsequence =
  "It is copied to this computer, and only the copy changes. Exporting it blocks it until the export finishes.";

/**
 * The real database, once it is allowed: it has an id, and the person confirmed it (on a terminal)
 * or said `--yes`. Input typed behind the confirmation is dropped until the database is open.
 */
async function openRemote(
  adapter: CliAdapter,
  { cwd, chosen }: { cwd: string; chosen: ChosenDatabase },
  options: ConsoleOptions,
  io: ConsoleIo,
): Promise<OpenBinding | string> {
  const sandbox = isSandbox(options);
  const target = adapter.remote(chosen, sandbox ? "sandbox" : "open");
  if (typeof target === "string") return target;
  let release = async () => {};
  if (options.yes !== true) {
    if (io.terminal !== true) {
      return "Opening a remote database asks you to confirm it: run this on a terminal, or add --yes";
    }
    const confirmation = await confirmRemote({
      input: io.input,
      output: io.output,
      target,
      ...(sandbox && { consequence: sandboxConsequence }),
    });
    ({ release } = confirmation);
    if (!confirmation.confirmed) {
      await release();
      return "Not opened.";
    }
  }
  const opened = await adapter.open(cwd, chosen, { remote: true, sandbox });
  await release();
  return opened;
}

/** Whether a stream is a terminal, which colors what is written to it. */
function isTerminal(stream: Writable): boolean {
  return stream instanceof WriteStream;
}

/** What a session needs from the open database: the scope, and how to run a line inside it. */
type Opened = Pick<SessionOptions, "scope" | "commands" | "withDatabase">;

/** What a console run came to: its exit code, and what it has for stdout and for stderr. */
interface Finished {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** Runs `code` once, and returns its output rather than writing it: that waits until it is closed. */
function runOnce(code: string, opened: Opened, io: ConsoleIo, errors: Writable): Promise<Finished> {
  return runScript({
    code,
    ...opened,
    colors: { result: isTerminal(io.output), error: isTerminal(errors) },
  });
}

/** What opening the console found: where its history goes, the project's Models, the open binding. */
interface Prepared {
  /** The chosen database's binding: the name its Models read. */
  binding: string;
  /** The adapter's folder for the command's local files: the history's. */
  stateFolder: string;
  project: ConsoleProject;
  opened: OpenBinding;
}

/** Everything else that has to be true before a session starts, or why it isn't. */
async function prepare(
  loaded: LoadedProject,
  cwd: string,
  options: ConsoleOptions,
  io: ConsoleIo,
): Promise<Prepared | string> {
  const found = chosenDatabase(loaded, options);
  if (typeof found === "string") return found;
  const { adapter, chosen } = found;
  const project = await loadProject(adapterEntry(adapter), cwd, options.models);
  if (typeof project === "string") return project;
  const opened = await (options.remote === true
    ? openRemote(adapter, { cwd, chosen }, options, io)
    : adapter.open(cwd, chosen, { remote: false, sandbox: isSandbox(options) }));
  if (typeof opened === "string") return opened;
  return { binding: chosen.binding, stateFolder: adapter.stateFolder(chosen), project, opened };
}

/** Where a console talks: its own ends, what it says besides results, and its error stream. */
interface Talk {
  io: ConsoleIo;
  say: (line: string) => void;
  errors: Writable;
}

/** The session, or the one piece of code, on the open database; the exit code. */
async function converse(
  options: ConsoleOptions,
  { stateFolder, project, opened }: Prepared,
  { io, say, errors }: Talk,
): Promise<Finished> {
  const scripted = options.eval !== undefined;
  const remote = options.remote === true;
  const { library, models } = project;
  const { commands, onQuery } = consoleCommands(project, {
    verbose: options.verbose === true,
    write: scripted ? say : (line) => io.output.write(`${line}\n`),
    dim: scripted ? isTerminal(errors) : io.terminal === true,
  });
  const database = library.connect(opened.binding, { ...opened.connectOptions, onQuery });
  say(opened.description);
  for (const note of opened.notes ?? []) say(note);
  if (isSandbox(options)) say("Sandbox: changes are discarded on exit");
  say(`Models: ${Object.keys(models).join(", ")}`);
  const inside: Opened = {
    scope: { ...models, db: database },
    commands,
    withDatabase: async (run) => void (await library.withDatabase(database, run)),
  };
  if (options.eval !== undefined) return runOnce(options.eval, inside, io, errors);
  const session = startSession({
    ...io,
    ...inside,
    prompt: promptFor(remote, isSandbox(options), io.terminal === true),
    // What is typed against a real database stays out of the history unless it is asked for.
    historyFile: (options.history ?? !remote) ? historyFileFor(stateFolder, remote) : undefined,
  });
  await session.closed;
  return { exitCode: 0, stdout: "", stderr: "" };
}

/**
 * Runs `body` with the binding's environment variable set as the plugin says, when it says, so a
 * Model's statics, which read the variable first, use the console's database; then puts it back.
 */
async function withBindingVariable<T>(
  { binding, opened }: Prepared,
  body: () => Promise<T>,
): Promise<T> {
  if (opened.variable === undefined) return body();
  const before = process.env[binding];
  process.env[binding] = opened.variable;
  try {
    return await body();
  } finally {
    if (before === undefined) delete process.env[binding];
    else process.env[binding] = before;
  }
}

/** Runs the console until its input ends; the exit code. */
export async function runConsole(
  options: ConsoleOptions,
  print: (line: string) => void,
  io: ConsoleIo = standardIo(),
): Promise<number> {
  const errors = io.error ?? process.stderr;
  // A script's output is its result alone: all else it says (even a refusal) goes to stderr.
  const say = options.eval === undefined ? print : (line: string) => void errors.write(`${line}\n`);
  const cwd = options.cwd ?? process.cwd();
  const loaded = await loadForCommand(cwd, options, say);
  if (loaded === undefined) return 1;
  const prepared = await prepare(loaded, cwd, options, io);
  if (typeof prepared === "string") return refused(say, prepared);
  let finished: Finished;
  let closing: unknown;
  try {
    finished = await withBindingVariable(prepared, () =>
      converse(options, prepared, { io, say, errors }),
    );
  } finally {
    // Closed before a script's result is written: a database that won't close is no success.
    closing = await prepared.opened.dispose().then(
      () => undefined,
      (error: unknown) => error,
    );
  }
  if (closing !== undefined) {
    say(`Couldn't close the database: ${(closing as Error).message}`);
    return 1;
  }
  io.output.write(finished.stdout);
  errors.write(finished.stderr);
  return finished.exitCode;
}
