// `arbor migrate` on /sqlite: the core's runner applies the database's migrations to the file its entry's `path` names, always through node:sqlite.
import {
  migrationFiles,
  ownTransactions,
  type ChosenDatabase,
  type MigrateOutput,
  type RunMode,
} from "@forestfuture/arbor/cli";
import { databaseFile, existingFile } from "./file.ts";
import { migrateFile } from "./runner.ts";
import { transactionControl } from "./transaction-control.ts";

/**
 * Applies the chosen database's pending migrations to its file, or marks them as applied on the
 * file that's there (#903); the exit code.
 */
export async function migrate(
  _cwd: string,
  chosen: ChosenDatabase,
  { mode }: { remote: boolean; mode: RunMode },
  io: MigrateOutput,
): Promise<number> {
  const say = (line: string) => io.output(`${line}\n`);
  const refused = (problem: string) => {
    say(problem);
    return 1;
  };
  const file = mode === "mark" ? existingFile(chosen) : databaseFile(chosen);
  if (typeof file === "string") return refused(file);
  const files = migrationFiles(chosen.migrationsDir);
  if (typeof files === "string") return refused(files);
  // Marking runs none of their SQL.
  const own = mode === "mark" ? undefined : ownTransactions(files, transactionControl);
  if (own !== undefined) return refused(own);
  say(`Local database ${chosen.binding} (${file.shown})`);
  return migrateFile({ path: file.path, table: chosen.migrationsTable, mode }, files, say);
}
