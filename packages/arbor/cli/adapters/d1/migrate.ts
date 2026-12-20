// `arbor migrate` on D1: the project's own Wrangler applies the database's migrations, locally or remotely, or `--mark-applied` records them (#903).
import type { ChosenDatabase, MigrateOutput, RunMode } from "@forestfuture/arbor/cli";
import { markApplied } from "./mark-applied.ts";
import { runWrangler } from "./wrangler-cli.ts";

/**
 * Runs `wrangler d1 migrations apply <binding>`, `--local` or `--remote`, with the project's
 * config, as a person would. What Wrangler prints goes to `io`; it resolves to Wrangler's exit code.
 * With `mode` "mark", records them in Wrangler's record instead, without running them (#903).
 */
export function migrate(
  cwd: string,
  chosen: ChosenDatabase,
  { remote, mode }: { remote: boolean; mode: RunMode },
  io: MigrateOutput,
): Promise<number> {
  if (mode === "mark") return markApplied(cwd, chosen, remote, io);
  const { binding, configFile } = chosen;
  const where = remote ? "--remote" : "--local";
  const args = ["d1", "migrations", "apply", binding, where];
  return runWrangler({ cwd, configFile, command: "migrate", args, output: io.output });
}
