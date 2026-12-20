// `arbor migrate --mark-applied` on D1 (#903): records the pending migrations in Wrangler's own record, locally or remotely, through the binding the console opens, without running them.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { migrationNames, type ChosenDatabase, type MigrateOutput } from "@forestfuture/arbor/cli";
import { localState, openLocalBinding, openRemoteBinding } from "./binding.ts";

/** The part of a D1 binding marking uses. */
interface D1Marking {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      run(): Promise<unknown>;
      all(): Promise<{ results: Record<string, unknown>[] }>;
    };
    run(): Promise<unknown>;
    all(): Promise<{ results: Record<string, unknown>[] }>;
  };
}

/** A name in double quotes, as Wrangler quotes its record's. */
const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** Wrangler's record of applied migrations, created as Wrangler creates it, when it isn't there. */
const createRecord = (table: string) => `CREATE TABLE IF NOT EXISTS ${quoted(table)}(
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT UNIQUE,
  applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
)`;

/** The database's own tables: not SQLite's, Cloudflare's (`_cf_…`), or the record `table`. */
const ownTables = `SELECT name FROM sqlite_master WHERE type = 'table'
  AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name <> ?`;

/**
 * Records each of `names` the record doesn't have, saying each; the exit code. A database with no
 * tables is refused, since nothing has run its migrations: Wrangler makes an empty one for a
 * binding with no local state of its own, and marking it would leave its tables never made.
 */
async function markOn(
  db: D1Marking,
  { binding, table, names }: { binding: string; table: string; names: readonly string[] },
  say: (line: string) => void,
): Promise<number> {
  const { results: tables } = await db.prepare(ownTables).bind(table).all();
  if (tables.length === 0) {
    say(
      `${binding}'s database has no tables, so nothing has run its migrations: run \`arbor migrate\``,
    );
    return 1;
  }
  await db.prepare(createRecord(table)).run();
  const { results } = await db.prepare(`SELECT name FROM ${quoted(table)}`).all();
  const applied = new Set(results.map((row) => String(row["name"])));
  const pending = names.filter((name) => !applied.has(name));
  for (const name of pending) {
    await db
      .prepare(`INSERT INTO ${quoted(table)} (name) VALUES (?)`)
      .bind(name)
      .run();
    say(`Marked ${name} as applied`);
  }
  if (pending.length === 0) say("No migrations to mark");
  return 0;
}

/** The chosen database's local or remote binding, or why it can't be opened; never an empty local one made. */
function opened(cwd: string, chosen: ChosenDatabase, remote: boolean) {
  if (remote) return openRemoteBinding(cwd, chosen, "migrate");
  if (!existsSync(join(localState(chosen), "d1"))) {
    return Promise.resolve(
      `${chosen.binding} has no local database in .wrangler/state: run \`arbor migrate\` first`,
    );
  }
  return openLocalBinding(cwd, chosen, "migrate");
}

/**
 * Records the chosen database's pending migrations as applied in Wrangler's record, by the names
 * Wrangler gives them, locally or with `remote` on the real database; the exit code.
 */
export async function markApplied(
  cwd: string,
  chosen: ChosenDatabase,
  remote: boolean,
  io: MigrateOutput,
): Promise<number> {
  const say = (line: string) => io.output(`${line}\n`);
  const names = migrationNames(chosen);
  if (typeof names === "string") {
    say(names);
    return 1;
  }
  const binding = await opened(cwd, chosen, remote);
  if (typeof binding === "string") {
    say(binding);
    return 1;
  }
  say(binding.description);
  try {
    const marking = { binding: chosen.binding, table: chosen.migrationsTable, names };
    return await markOn(binding.binding as D1Marking, marking, say);
  } catch (error) {
    say(`Couldn't mark ${chosen.binding}'s migrations: ${(error as Error).message}`);
    return 1;
  } finally {
    await binding.dispose();
  }
}
