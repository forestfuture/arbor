// The SQLite file a database's entry names: its `path`, `storage/development.sqlite3` by default, relative to its config file's folder, with `${NAME}` read from the environment.
import { dirname, resolve } from "node:path";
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

/** The chosen database's file, or why its path can't be read. */
export function databaseFile(chosen: ChosenDatabase): DatabaseFile | string {
  const value = typeof chosen.entry["path"] === "string" ? chosen.entry["path"] : defaultPath;
  const unset = [...value.matchAll(variable)].find(([, name]) => process.env[name!] === undefined);
  if (unset !== undefined) return `${chosen.binding}'s path names ${unset[0]}, which isn't set`;
  const shown = value.replaceAll(variable, (_, name: string) => process.env[name]!);
  return { shown, path: resolve(dirname(chosen.configFile), shown) };
}
