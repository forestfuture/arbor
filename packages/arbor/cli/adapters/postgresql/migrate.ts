// `arbor migrate` on Postgres: the core's runner applies the database's migrations to its local url, or with `--remote` its remoteUrl.
import {
  migrationFiles,
  ownTransactions,
  type ChosenDatabase,
  type MigrateOutput,
  type RunMode,
} from "@forestfuture/arbor/cli";
import { migrateOn } from "./runner.ts";
import { target } from "./targets.ts";
import { transactionControl } from "./transaction-control.ts";

/**
 * Applies the chosen database's pending migrations, locally or remotely, or marks them as applied
 * (#903); the exit code.
 */
export async function migrate(
  _cwd: string,
  chosen: ChosenDatabase,
  { remote, mode }: { remote: boolean; mode: RunMode },
  io: MigrateOutput,
): Promise<number> {
  const say = (line: string) => io.output(`${line}\n`);
  const refused = (problem: string) => {
    say(problem);
    return 1;
  };
  const reached = target(chosen, remote);
  if (typeof reached === "string") return refused(reached);
  const files = migrationFiles(chosen.migrationsDir);
  if (typeof files === "string") return refused(files);
  // Marking runs none of their SQL.
  const own = mode === "mark" ? undefined : ownTransactions(files, transactionControl);
  if (own !== undefined) return refused(own);
  say(reached.description);
  return migrateOn({ url: reached.url, table: chosen.migrationsTable, mode }, files, say);
}
