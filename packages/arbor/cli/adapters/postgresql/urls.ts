// Where a Postgres connection string points, for a person: its host and its database, as `pg` reads them.
import { pgDriver } from "./drivers.ts";

/** The server and database `pg` connects to with a connection string, as it reads one; none when it can't. */
function parsed(url: string): { host: string; database: string } | undefined {
  const pg = pgDriver();
  if (typeof pg === "string") return undefined;
  try {
    const client = new pg.Client({ connectionString: url });
    return { host: client.host, database: client.database ?? client.user ?? "postgres" };
  } catch {
    return undefined;
  }
}

/** Where a connection string points, for a person: its host (or socket folder), never its password. */
export function hostOf(url: string): string {
  return parsed(url)?.host || "its server";
}

/** The database a connection string names, for a person to type: as `pg` reads it, its user's by default. */
export function databaseNameOf(url: string): string {
  return parsed(url)?.database ?? "postgres";
}
