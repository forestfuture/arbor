// The SQLite file a database's entry names: its `path` (or `file:` URL), `storage/development.sqlite3` by default, relative to its config file's folder, with `${NAME}` read from the environment; and one that's there already.
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ChosenDatabase } from "@forestfuture/arbor/cli";

/** The file a database is in when its entry names none, as `init` writes it. */
export const defaultPath = "storage/development.sqlite3";

/** `${NAME}`: a variable's value, put in its place. */
const variable = /\$\{(\w+)\}/g;

/** A database's file: as a person reads it, and where it is. */
export interface DatabaseFile {
  /** The entry's path with its variables read, as a message names it. */
  shown: string;
  /** Its absolute path. */
  path: string;
}

/** A `file:` URL's query that opens it in memory, whatever its path. */
const inMemoryQuery = /(?:^|&)(?:mode=memory|vfs=memdb)(?:&|$)/;

/** `text` with its percent escapes decoded, or as it is when one is malformed, as SQLite reads it. */
function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * The file a path or `file:` URL names, as the library opens one; undefined when SQLite opens it in
 * memory. A URL with no `//` holds a path, relative or not.
 */
function namedFile(value: string): string | undefined {
  if (value === "" || value === ":memory:") return undefined;
  if (!value.startsWith("file:")) return value;
  const [named = "", query = ""] = value.slice("file:".length).split("#")[0]!.split("?");
  if (named === "" || named.endsWith(":memory:") || inMemoryQuery.test(query)) return undefined;
  return named.startsWith("//") ? fileURLToPath(`file:${named}`) : decoded(named);
}

/** The chosen database's file, or why its path can't be read or names no file. */
export function databaseFile(chosen: ChosenDatabase): DatabaseFile | string {
  const { binding } = chosen;
  const value = typeof chosen.entry["path"] === "string" ? chosen.entry["path"] : defaultPath;
  const unset = [...value.matchAll(variable)].find(([, name]) => process.env[name!] === undefined);
  if (unset !== undefined) return `${binding}'s path names ${unset[0]}, which isn't set`;
  let shown: string | undefined;
  try {
    shown = namedFile(value.replaceAll(variable, (_, name: string) => process.env[name]!));
  } catch (error) {
    return `${binding}'s path is a file: URL that names no file here: ${(error as Error).message}`;
  }
  if (shown === undefined) return `${binding}'s path opens a database in memory, not a file`;
  return { shown, path: resolve(dirname(chosen.configFile), shown) };
}

/**
 * The chosen database's file once `migrate` has made it, or why it can't be read: a missing one is
 * refused, not created empty.
 */
export function existingFile(chosen: ChosenDatabase): DatabaseFile | string {
  const file = databaseFile(chosen);
  if (typeof file === "string" || existsSync(file.path)) return file;
  return `${chosen.binding} has no database at ${file.shown}: run \`arbor migrate\` first`;
}
