// Postgres's part in the core's migration runner: a `pg` client on the database, its advisory lock, its transaction, and a `TEXT` version column.
import {
  runMigrations,
  type MigrationFile,
  type MigrationTarget,
  type RunMode,
} from "@forestfuture/arbor/cli";
import { columnNames } from "./catalog.ts";
import { connected, type Client } from "./client.ts";
import { hostOf } from "./urls.ts";

/** One lock per database and schema: a run while another holds it is refused. */
const lock = `hashtext('arbor migrate ' || current_database() || '.' || current_schema())`;

/** Takes the advisory lock: why it couldn't, if it couldn't. */
async function takeLock(client: Client): Promise<string | undefined> {
  try {
    const { rows } = await client.query({ text: `SELECT pg_try_advisory_lock(${lock}) AS locked` });
    return rows[0]?.["locked"] === true
      ? undefined
      : "Another migrate is running on this database; run it again once that one's done";
  } catch (error) {
    return `Couldn't take the migrations' lock: ${(error as Error).message}`;
  }
}

/** The database as the runner migrates it, through `client`, recording versions in `table`. */
function migrationTarget(client: Client, table: string): MigrationTarget {
  const query = async (text: string, values?: readonly unknown[]) =>
    (await client.query({ text, ...(values !== undefined && { values: [...values] }) })).rows;
  return {
    table,
    versionType: "TEXT",
    placeholder: "$1",
    query,
    columns: (name) => columnNames(query, name),
    async transaction(body) {
      try {
        await query("BEGIN");
        await body();
        await query("COMMIT");
      } catch (error) {
        await query("ROLLBACK").catch(() => {});
        throw error;
      }
    },
    lock: () => takeLock(client),
  };
}

/**
 * Applies the folder's pending migrations to the database `url` names, recording them in `table`
 * and holding an advisory lock while it does; with `mode` "mark", only records them. What it does goes to `say`; it resolves to the exit
 * code.
 */
export async function migrateOn(
  { url, table, mode }: { url: string; table: string; mode: RunMode },
  files: readonly MigrationFile[],
  say: (line: string) => void,
): Promise<number> {
  const client = await connected(url);
  if (typeof client === "string") {
    say(`Couldn't connect to ${hostOf(url)}: ${client}`);
    return 1;
  }
  try {
    return await runMigrations(migrationTarget(client, table), files, say, mode);
  } finally {
    await client.end();
  }
}
