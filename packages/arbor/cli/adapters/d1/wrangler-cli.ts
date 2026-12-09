// Running the project's own Wrangler's command line (the Worker's, beside its config, first): `arbor migrate`'s and a remote sandbox's export.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveWrangler } from "./installed-wrangler.ts";

/** The project's own Wrangler's command line script, or why there's none, naming the command to run again. */
function wranglerBin(cwd: string, configFile: string, command: string): string | string[] {
  const manifest = resolveWrangler(cwd, configFile, "wrangler/package.json");
  if (manifest === undefined) {
    return [`wrangler isn't installed here (install it, then run arbor ${command} again)`];
  }
  return join(dirname(fileURLToPath(manifest)), "bin", "wrangler.js");
}

/** How a Wrangler command is run: its arguments, the config it reads, and where its output goes. */
export interface WranglerRun {
  cwd: string;
  configFile: string;
  /** The config Wrangler reads, when it isn't `configFile`, such as one holding a single database. */
  readConfig?: string;
  /** The arbor command running it, which a missing Wrangler's message says to run again. */
  command: string;
  /** Wrangler's arguments, `--config` left out. */
  args: string[];
  /** Each piece of what Wrangler prints, on either stream. */
  output: (text: string) => void;
}

/**
 * Runs Wrangler with the project's config (or `readConfig`), in its folder, as a person would, with
 * `CI=1` so it never asks; resolves to its exit code. A missing Wrangler is said to `output`.
 */
export function runWrangler(run: WranglerRun): Promise<number> {
  const { cwd, configFile, command, args, output } = run;
  const bin = wranglerBin(cwd, configFile, command);
  if (Array.isArray(bin)) {
    output(`${bin[0]}\n`);
    return Promise.resolve(1);
  }
  const child = spawn(process.execPath, [bin, ...args, "--config", run.readConfig ?? configFile], {
    cwd: dirname(configFile),
    env: { ...process.env, CI: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (chunk: Buffer) => output(chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => output(chunk.toString()));
  return new Promise((resolve) => {
    child.on("error", (error) => {
      output(`Couldn't run wrangler: ${error.message}\n`);
      resolve(1);
    });
    child.on("close", (code) => resolve(code ?? 1));
  });
}
