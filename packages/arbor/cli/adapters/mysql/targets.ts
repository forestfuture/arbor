// Which database a command reaches: the entry's url, or with `--remote` its remoteUrl, named for a person by its database and host.
import { basename } from "node:path";
import { connectionString, type ChosenDatabase, type RemoteTarget } from "@forestfuture/arbor/cli";

/** A connection string's database and host, as mysql2 reads them; or why it names no database. */
function parsed(url: string, where: string): { database: string; host: string } | string {
  let parts: URL;
  try {
    parts = new URL(url);
  } catch {
    return `${where} isn't a connection string mysql2 reads (mysql://user@host:3306/shop)`;
  }
  const database = decodeURIComponent(parts.pathname.slice(1));
  if (database === "") {
    return `${where} names no database: add its name after the host (mysql://…/shop)`;
  }
  return { database, host: parts.hostname || "localhost" };
}

/** A database the command reaches: its connection string, its name, and how a person reads it. */
export interface Reached {
  url: string;
  database: string;
  /** Its host, for a person: never its password. */
  host: string;
  description: string;
}

/** The real database the entry's `remoteUrl` names, or why there's none. */
export function remoteTarget(chosen: ChosenDatabase): RemoteTarget | string {
  const reached = target(chosen, true);
  if (typeof reached === "string") return reached;
  return { name: reached.database, description: reached.description };
}

/**
 * The connection string a command uses, local or remote, and how it names the database; or why
 * there's none, saying who needs it.
 */
export function target(
  chosen: ChosenDatabase,
  remote: boolean,
  needs = "migrate needs",
): Reached | string {
  const setting = remote ? "remoteUrl" : "url";
  const url = connectionString(chosen.entry, setting);
  if (url === undefined) {
    const need = remote ? "--remote needs" : `${needs} for the local database`;
    return `${chosen.binding} has no ${setting} in ${basename(chosen.configFile)}, which ${need}`;
  }
  if (typeof url !== "string") return url.error;
  const named = parsed(url, `${chosen.binding}'s ${setting}`);
  if (typeof named === "string") return named;
  const kind = remote ? "Remote" : "Local";
  const description = `${kind} database ${chosen.binding} (${named.database} on ${named.host})`;
  return { url, database: named.database, host: named.host, description };
}
