// Compares the migrations a local database has applied with its folder's: the pending ones, which the schema refuses, and the ones only the database has, which it notes.
import { shown } from "../project/paths.ts";
import type { DatabaseSnapshot } from "../project/snapshot.ts";

/** Why the schema isn't written while the folder has migrations the database hasn't applied. */
export function pendingRefusal(
  db: DatabaseSnapshot,
  applied: readonly string[],
): string | undefined {
  const done = new Set(applied);
  const pending = (db.migrations ?? []).map(({ name }) => name).filter((name) => !done.has(name));
  if (pending.length === 0) return undefined;
  const { binding } = db.target.database;
  return `${binding} has pending migrations: ${pending.join(", ")}. Run \`arbor migrate\` first`;
}

/**
 * A note naming the migrations the database has applied that its folder doesn't have, as after
 * switching to a branch without them; the schema is written as the database has it.
 */
export function onlyAppliedNote(
  cwd: string,
  db: DatabaseSnapshot,
  applied: readonly string[],
): string | undefined {
  const inFolder = new Set((db.migrations ?? []).map(({ name }) => name));
  const missing = applied.filter((name) => !inFolder.has(name));
  if (missing.length === 0) return undefined;
  const { binding } = db.target.database;
  const folder = `${shown(cwd, db.target.migrationsDir)}/`;
  return `${binding}'s local database has applied migrations that aren't in ${folder} (${missing.join(", ")}); the schema includes what they did`;
}
