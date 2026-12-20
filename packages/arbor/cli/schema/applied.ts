// Compares the migrations a local database has applied with its folder's: the pending ones, which the schema refuses (saying to mark them as applied when another tool's migrations may have run, #904), and the ones only the database has, which it notes.
import { shown } from "../project/paths.ts";
import type { DatabaseSnapshot } from "../project/snapshot.ts";
import { migrationTool } from "../project/tools.ts";

/** Why the schema isn't written while the folder has migrations the database hasn't applied. */
export function pendingRefusal(
  db: DatabaseSnapshot,
  applied: readonly string[],
): string | undefined {
  const done = new Set(applied);
  const pending = (db.migrations ?? []).map(({ name }) => name).filter((name) => !done.has(name));
  if (pending.length === 0) return undefined;
  const { binding } = db.target.database;
  return `${binding} has pending migrations: ${pending.join(", ")}. ${nextStep(db)}`;
}

/**
 * What to do about pending migrations: run them, or, when Drizzle's or Prisma's migrations are
 * the project's, mark them as applied if that tool ran them already (#904).
 */
function nextStep(db: DatabaseSnapshot): string {
  const tool = migrationTool(db.toolsFound, db.migrations ?? []);
  if (tool === undefined) return "Run `arbor migrate` first";
  return `If ${tool} already ran them, mark them as applied with \`arbor migrate --mark-applied\`; otherwise run \`arbor migrate\``;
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
