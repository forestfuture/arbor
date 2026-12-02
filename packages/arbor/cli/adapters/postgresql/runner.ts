// Postgres's part in the core's migration runner: a `pg` client on the database, its advisory lock, its transaction, and a `TEXT` version column.
import { runMigrations, type MigratedDatabase, type MigrationFile } from "@forestfuture/arbor/cli";
import { connected, type Client } from "./client.ts";
import { hostOf } from "./urls.ts";

/** One lock per database and schema: a run while another holds it is refused. */
const lock = `hashtext('arbor migrate ' || current_database() || '.' || current_schema())`;

/** The columns of a table in the current schema, by its name. */
const columnsQuery =
  "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1";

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
function migrated(client: Client, table: string): MigratedDatabase {
  const query = async (text: string, values?: readonly unknown[]) =>
    (await client.query({ text, ...(values !== undefined && { values: [...values] }) })).rows;
  return {
    table,
    versionType: "TEXT",
    placeholder: "$1",
    query,
    columns: async (name) =>
      (await query(columnsQuery, [name])).map((row) => String(row["column_name"])),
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
 * and holding an advisory lock while it does. What it does goes to `say`; it resolves to the exit
 * code.
 */
export async function migrateOn(
  { url, table }: { url: string; table: string },
  files: readonly MigrationFile[],
  say: (line: string) => void,
): Promise<number> {
  const client = await connected(url);
  if (typeof client === "string") {
    say(`Couldn't connect to ${hostOf(url)}: ${client}`);
    return 1;
  }
  try {
    return await runMigrations(migrated(client, table), files, say);
  } finally {
    await client.end();
  }
}
