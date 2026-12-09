// A sandbox of a project's remote D1 (#107): its export, through the project's own Wrangler, imported into a local D1 of its own, which closing the console removes.
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  discardedOnClose,
  sandboxFolder,
  type ChosenDatabase,
  type OpenBinding,
} from "@forestfuture/arbor/cli";
import { openLocalState } from "./binding.ts";
import { remoteId, remoteTarget } from "./remote.ts";
import { accountIdIn } from "./wrangler.ts";
import { runWrangler } from "./wrangler-cli.ts";

/**
 * Why Wrangler failed, from what it printed: its error line, or else its last line, with any URL
 * left out, since an export's output holds a presigned link to the database's data.
 */
function failureLine(printed: string): string {
  const lines = printed
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const line = lines.find((each) => each.includes("ERROR")) ?? lines.at(-1) ?? "no reason given";
  return line.replaceAll(/https?:\/\/\S+/g, "<url>");
}

/** The binding as the sandbox copies it, and the Wrangler config, holding it alone, its commands read. */
interface Copying {
  chosen: ChosenDatabase;
  config: string;
}

/**
 * Runs one Wrangler command on the binding being copied, with its config; undefined, or why it
 * failed. Its output is never shown.
 */
async function runQuietly(
  cwd: string,
  { chosen: { binding, configFile }, config }: Copying,
  args: string[],
): Promise<string | undefined> {
  let printed = "";
  const output = (text: string) => void (printed += text);
  const run = { cwd, configFile, readConfig: config, command: "console", args, output };
  const code = await runWrangler(run);
  return code === 0 ? undefined : `${binding}: ${failureLine(printed)}`;
}

/** Seconds since `start`, to a tenth. */
const secondsSince = (start: number) => Math.round((performance.now() - start) / 100) / 10;

/**
 * Exports the remote database to a dump in `folder`, imports it into a local D1 there, and
 * deletes the dump at once; how long the export took, or why it failed.
 */
async function importRemote(
  cwd: string,
  copying: Copying,
  folder: string,
): Promise<{ seconds: number } | string> {
  const { binding } = copying.chosen;
  const dump = join(folder, "export.sql");
  const start = performance.now();
  const exported = await runQuietly(cwd, copying, [
    "d1",
    "export",
    binding,
    "--remote",
    "--output",
    dump,
    "--skip-confirmation",
  ]);
  if (exported !== undefined) return `Wrangler couldn't export ${exported}`;
  const seconds = secondsSince(start);
  try {
    const persist = ["--persist-to", join(folder, "state")];
    const args = ["d1", "execute", binding, "--local", "--file", dump, "--yes", ...persist];
    const imported = await runQuietly(cwd, copying, args);
    if (imported !== undefined) return `Wrangler couldn't import the export of ${imported}`;
  } finally {
    rmSync(dump, { force: true });
  }
  return { seconds };
}

/**
 * The binding as the sandbox copies it: its entry with the copied database's id as its
 * `database_id`, the preview database's when it has one, as `--remote` opens it, since `wrangler
 * d1 export --remote` exports `database_id`'s; and a Wrangler config in `folder` holding that entry
 * alone, with the project's `account_id`, for the export, the import and the copy to read.
 */
function copying(chosen: ChosenDatabase, folder: string): Copying {
  const { preview_database_id: _, ...entry } = chosen.entry;
  const copied = { ...chosen, entry: { ...entry, database_id: remoteId(chosen.entry, "sandbox") } };
  const config = join(folder, "wrangler.json");
  const accountId = accountIdIn(chosen.configFile);
  writeFileSync(config, JSON.stringify({ account_id: accountId, d1_databases: [copied.entry] }));
  return { chosen: copied, config };
}

/**
 * The chosen binding's remote database, exported through the project's own Wrangler and imported
 * into a local D1 in a folder of its own: nothing is written to Cloudflare, and the folder, with
 * the copy of the data, is removed when the console closes, or the process exits.
 */
export async function openRemoteSandbox(
  cwd: string,
  chosen: ChosenDatabase,
): Promise<OpenBinding | string> {
  const target = remoteTarget(chosen, "sandbox");
  if (typeof target === "string") return target;
  const folder = sandboxFolder();
  const copy = copying(chosen, folder.path);
  const imported = await importRemote(cwd, copy, folder.path);
  if (typeof imported === "string") return discardedOnClose(imported, folder);
  const state = join(folder.path, "state/v3");
  const opened = await openLocalState(cwd, copy.chosen, state, target.description);
  if (typeof opened === "string") return discardedOnClose(opened, folder);
  const notes = [`Exported ${chosen.binding} in ${imported.seconds} s`];
  return discardedOnClose({ ...opened, notes }, folder);
}
