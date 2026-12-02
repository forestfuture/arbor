// `arbor migrate` on Postgres: the core's runner applies the database's migrations to its local url, or with `--remote` its remoteUrl.
import { migrationFiles, type ChosenDatabase, type MigrateOutput } from "@forestfuture/arbor/cli";
import { migrateOn } from "./runner.ts";
import { target } from "./targets.ts";
import { ownTransactions } from "./transaction-control.ts";

/** Applies the chosen database's pending migrations, locally or remotely; the exit code. */
export async function migrate(
  _cwd: string,
  chosen: ChosenDatabase,
  { remote }: { remote: boolean },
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
  const own = ownTransactions(files.map(({ file, sql }) => ({ name: file, sql })));
  if (own !== undefined) return refused(own);
  say(reached.description);
  return migrateOn({ url: reached.url, table: chosen.migrationsTable }, files, say);
}
