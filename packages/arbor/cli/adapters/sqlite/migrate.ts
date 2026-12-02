// `arbor migrate` on /sqlite: the core's runner applies the database's migrations to the file its entry's `path` names, always through node:sqlite.
import {
  migrationFiles,
  ownTransactions,
  type ChosenDatabase,
  type MigrateOutput,
} from "@forestfuture/arbor/cli";
import { databaseFile } from "./file.ts";
import { migrateFile } from "./runner.ts";
import { transactionControl } from "./transaction-control.ts";

/** Applies the chosen database's pending migrations to its file; the exit code. */
export async function migrate(
  _cwd: string,
  chosen: ChosenDatabase,
  _options: { remote: boolean },
  io: MigrateOutput,
): Promise<number> {
  const say = (line: string) => io.output(`${line}\n`);
  const refused = (problem: string) => {
    say(problem);
    return 1;
  };
  const file = databaseFile(chosen);
  if (typeof file === "string") return refused(file);
  const files = migrationFiles(chosen.migrationsDir);
  if (typeof files === "string") return refused(files);
  const own = ownTransactions(files, transactionControl);
  if (own !== undefined) return refused(own);
  say(`Local database ${chosen.binding} (${file.shown})`);
  return migrateFile({ path: file.path, table: chosen.migrationsTable }, files, say);
}
