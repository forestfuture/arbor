// A project's D1 binding, local or remote, opened through its own Wrangler: the console's (#104), its sandbox's local copy (#107), and the local one `arbor schema` reads.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { discardedOnClose, type ChosenDatabase, type OpenBinding } from "@forestfuture/arbor/cli";
import { remoteTarget } from "./remote.ts";
import { copyLocalState } from "./sandbox.ts";
import { accountIdIn } from "./wrangler.ts";
import { resolveWrangler } from "./installed-wrangler.ts";

interface Wrangler {
  getPlatformProxy: (options: {
    configPath: string;
    persist: { path: string } | false;
    remoteBindings: boolean;
  }) => Promise<{ env: Record<string, unknown>; dispose: () => Promise<void> }>;
}

/**
 * A Wrangler config holding only this D1 binding, in a folder of its own. `getPlatformProxy`
 * starts every binding a config declares, so the project's own config would bring its Durable
 * Objects, services and secrets (with their warnings, or failures) into a console that only
 * needs the database. The entry is the project's, verbatim, so Wrangler names the same local D1;
 * the `account_id` is carried so a remote proxy signs in to the project's account.
 */
function d1OnlyConfig(
  entry: Record<string, unknown>,
  accountId: string | undefined,
): { file: string; remove: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "arbor-console-"));
  const file = join(dir, "wrangler.jsonc");
  const config = { name: "arbor-console", account_id: accountId, d1_databases: [entry] };
  writeFileSync(file, JSON.stringify(config));
  return { file, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

/** The project's own wrangler, loaded (the Worker's, beside its config, first); or why it can't be. */
async function projectWrangler(
  cwd: string,
  configFile: string,
  command: string,
): Promise<Wrangler | string> {
  const file = resolveWrangler(cwd, configFile, "wrangler");
  if (file === undefined) {
    return `wrangler isn't installed here (install it, then run arbor ${command} again)`;
  }
  try {
    // Wrangler's entry is CommonJS: required natively, since jiti can't load its bundle.
    return createRequire(import.meta.url)(fileURLToPath(file)) as Wrangler;
  } catch (error) {
    return `Couldn't load wrangler: ${(error as Error).message}`;
  }
}

/** How a binding is opened: where its entry points, and what Wrangler is asked to keep. */
interface Opening {
  entry: Record<string, unknown>;
  persist: { path: string } | false;
  remoteBindings: boolean;
  /** The command opening it, which a missing Wrangler's message says to run again. */
  command: string;
  /** What to tell the person it is, given the binding's name. */
  describe: (binding: string) => string;
  /** What to say when Wrangler can't open it, given its reason. */
  failure: (binding: string, reason: string) => string;
}

async function open(
  cwd: string,
  { binding, configFile }: ChosenDatabase,
  opening: Opening,
): Promise<OpenBinding | string> {
  const wrangler = await projectWrangler(cwd, configFile, opening.command);
  if (typeof wrangler === "string") return wrangler;
  const config = d1OnlyConfig(opening.entry, accountIdIn(configFile));
  let proxy: Awaited<ReturnType<Wrangler["getPlatformProxy"]>>;
  try {
    proxy = await wrangler.getPlatformProxy({
      configPath: config.file,
      persist: opening.persist,
      remoteBindings: opening.remoteBindings,
    });
  } catch (error) {
    config.remove();
    return opening.failure(binding, (error as Error).message);
  }
  // A process that exits before `dispose` (a signal Wrangler turns into an exit) leaves no config.
  process.once("exit", config.remove);
  return {
    binding: proxy.env[binding],
    description: opening.describe(binding),
    dispose: async () => {
      process.off("exit", config.remove);
      try {
        await proxy.dispose();
      } finally {
        config.remove();
      }
    },
  };
}

/** Where Wrangler keeps the project's local D1s: `.wrangler/state/v3`, beside its config. */
export function localState({ configFile }: Pick<ChosenDatabase, "configFile">): string {
  return join(dirname(configFile), ".wrangler/state/v3");
}

/**
 * The chosen binding on the project's local D1, in the `.wrangler/state` beside the config that
 * `wrangler dev` and `wrangler d1 migrations apply --local` use (`getPlatformProxy`'s own default
 * is relative to the working directory, which can be anywhere). `remoteBindings: false` keeps it
 * local even for a binding the config marks `remote: true`, which Wrangler would otherwise use.
 */
export function openLocalBinding(
  cwd: string,
  chosen: ChosenDatabase,
  command = "console",
): Promise<OpenBinding | string> {
  return open(cwd, chosen, localOpening(chosen, localState(chosen), command));
}

/** How the chosen binding's local D1 is opened, from the state in `path`. */
function localOpening(
  chosen: ChosenDatabase,
  path: string,
  command: string,
  description = `Local database ${chosen.binding} (.wrangler/state)`,
): Opening {
  return {
    entry: chosen.entry,
    persist: { path },
    remoteBindings: false,
    command,
    describe: () => description,
    failure: (binding, reason) => `Wrangler couldn't open ${binding}: ${reason}`,
  };
}

/**
 * The chosen binding on a local D1 whose state is in `path` (Wrangler's `v3` folder), such as a
 * remote sandbox's import, described for the person as `description`.
 */
export function openLocalState(
  cwd: string,
  chosen: ChosenDatabase,
  path: string,
  description: string,
): Promise<OpenBinding | string> {
  return open(cwd, chosen, localOpening(chosen, path, "console", description));
}

/**
 * A sandbox of the chosen binding's local D1 (#107): its state is copied to a folder of its own,
 * which Wrangler opens in place of the project's, and which is removed when the console closes.
 */
export async function openLocalSandbox(
  cwd: string,
  chosen: ChosenDatabase,
): Promise<OpenBinding | string> {
  const folder = copyLocalState(localState(chosen));
  const opened = await open(cwd, chosen, localOpening(chosen, folder.path, "console"));
  return discardedOnClose(opened, folder);
}

const signInHint =
  "Sign in with 'wrangler login', or set CLOUDFLARE_API_TOKEN (and CLOUDFLARE_ACCOUNT_ID).";

/**
 * The chosen binding on the project's real D1, through Wrangler's remote proxy: its entry is
 * marked `remote: true` whatever the config says, since asking for `--remote` is the consent.
 * Nothing is kept locally. Which database that is follows Wrangler, `preview_database_id` first,
 * for the console; for `migrate`, it's always `database_id`, the one its confirmation names and
 * `wrangler d1 migrations apply --remote` changes (#903).
 */
export function openRemoteBinding(
  cwd: string,
  chosen: ChosenDatabase,
  use: "open" | "migrate" = "open",
): Promise<OpenBinding | string> {
  const target = remoteTarget(chosen, use);
  if (typeof target === "string") return Promise.resolve(target);
  const { preview_database_id: _preview, ...production } = chosen.entry;
  const entry = use === "migrate" ? production : chosen.entry;
  return open(cwd, chosen, {
    entry: { ...entry, remote: true },
    persist: false,
    remoteBindings: true,
    command: "console",
    describe: () => target.description,
    failure: (binding, reason) =>
      `Wrangler couldn't open ${binding} remotely: ${reason}\n${signInHint}`,
  });
}
