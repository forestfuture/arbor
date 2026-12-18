// What a remote open of a D1 binding reaches, named for a person before anything is opened.
import { basename } from "node:path";
import type { ChosenDatabase, CliAdapter, RemoteTarget } from "@forestfuture/arbor/cli";

/** What a command reaches the remote database for, as the plugin's `remote` is asked. */
type RemoteUse = Parameters<CliAdapter["remote"]>[1];

const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined);

/** The preview database's id, when `use` reaches it: the console's, and a sandbox's copy (#107). */
const previewIdFor = (entry: Record<string, unknown>, use: RemoteUse) =>
  use === "migrate" ? undefined : text(entry["preview_database_id"]);

/**
 * The id of the remote database a binding's entry points at, for `use`, or undefined when it has
 * none: see `remoteTarget`.
 */
export function remoteId(entry: Record<string, unknown>, use: RemoteUse): string | undefined {
  return previewIdFor(entry, use) ?? text(entry["database_id"]);
}

/**
 * The remote database this binding's entry points at, or why there's none: for the console and
 * its sandbox, `preview_database_id` when there is one, as `wrangler dev` opens it, or else
 * `database_id`; for `migrate`, always `database_id`, the one `wrangler d1 migrations apply
 * --remote` changes.
 */
export function remoteTarget(
  { binding, entry, configFile }: ChosenDatabase,
  use: RemoteUse = "open",
): RemoteTarget | string {
  const previewId = previewIdFor(entry, use);
  const id = remoteId(entry, use);
  if (id === undefined) {
    return `${binding} has no database_id in ${basename(configFile)}, which --remote needs`;
  }
  const name = text(entry["database_name"]) ?? binding;
  const kind = previewId === undefined ? "database" : "preview database";
  const target: RemoteTarget = {
    name,
    description: `Remote ${kind} ${binding} (${name}, id ${id})`,
  };
  return previewId === undefined
    ? target
    : {
        ...target,
        note: "That is the config's preview_database_id, which Wrangler opens in place of database_id.",
      };
}
