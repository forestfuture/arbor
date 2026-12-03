// What `arbor init` writes on /mysql: each Hyperdrive binding the Wrangler config beside the file declares whose local connection string is `mysql://`, or else, when `--adapter mysql` names it, `DATABASE_URL` (#700).
import { basename } from "node:path";
import type { InitResult } from "@forestfuture/arbor/cli";
import { hyperdriveIn, type Hyperdrive } from "./wrangler.ts";

/** The scheme that makes a Hyperdrive binding MySQL's: its local connection string's. */
const mysqlScheme = /^mysql:\/\//i;

/** The local database a project's folder suggests: `shop_development`. */
function guessedUrl(dir: string): string {
  const name = basename(dir)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
  return `mysql://root@localhost:3306/${name || "app"}_development`;
}

/** A database's entry with a guessed local `url`, and a note naming it, with why it's a guess. */
function guessed(dir: string, binding: string, why = "") {
  const url = guessedUrl(dir);
  const note = `${binding}${why ? ` ${why}, so its` : "'s"} url is a guess (${url}); set it to your local database`;
  return { entry: { url }, note };
}

/**
 * Whether a binding is MySQL's: its local connection string is `mysql://`, or, when `--adapter
 * mysql` names the adapter, it has none to say otherwise.
 */
function isMysql(binding: Hyperdrive, named: boolean): boolean {
  const local = binding.localConnectionString;
  return typeof local === "string" ? mysqlScheme.test(local) : named;
}

/** A binding's entry: its local connection string as the `url`, or a guess, noted. */
function entryOf(
  dir: string,
  file: string,
  binding: Hyperdrive,
): { entry: { url: string }; note?: string } {
  if (typeof binding.localConnectionString === "string") {
    return { entry: { url: binding.localConnectionString } };
  }
  return guessed(dir, binding.binding, `has no localConnectionString in ${basename(file)}`);
}

/**
 * The /mysql databases for `init`: each MySQL Hyperdrive binding in the Wrangler config in `dir`,
 * or, when `--adapter` named MySQL and there's none, `DATABASE_URL` with a guessed local database.
 */
export function init(dir: string, named: boolean): InitResult {
  const found = hyperdriveIn(dir);
  if (typeof found === "string") return found;
  const bindings = found?.bindings.filter((binding) => isMysql(binding, named)) ?? [];
  if (found !== undefined && bindings.length > 0) {
    const made = bindings.map(
      (binding) => [binding.binding, entryOf(dir, found.file, binding)] as const,
    );
    return {
      databases: Object.fromEntries(made.map(([binding, { entry }]) => [binding, entry])),
      notes: Object.fromEntries(
        made.flatMap(([binding, { note }]) => (note === undefined ? [] : [[binding, note]])),
      ),
    };
  }
  if (!named) return undefined;
  const { entry, note } = guessed(dir, "DATABASE_URL");
  return { databases: { DATABASE_URL: entry }, notes: { DATABASE_URL: note } };
}
