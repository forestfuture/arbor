// `arbor migrate` on D1: the project's own Wrangler applies the database's migrations, locally or remotely.
import type { ChosenDatabase, MigrateOutput, RunMode } from "@forestfuture/arbor/cli";
import { runWrangler } from "./wrangler-cli.ts";

/**
 * Runs `wrangler d1 migrations apply <binding>`, `--local` or `--remote`, with the project's
 * config, as a person would. What Wrangler prints goes to `io`; it resolves to Wrangler's exit code.
 */
export function migrate(
  cwd: string,
  { binding, configFile }: ChosenDatabase,
  { remote, mode }: { remote: boolean; mode: RunMode },
  io: MigrateOutput,
): Promise<number> {
  if (mode === "mark") {
    io.output("Marking migrations as applied isn't built for D1 yet\n");
    return Promise.resolve(1);
  }
  const where = remote ? "--remote" : "--local";
  const args = ["d1", "migrations", "apply", binding, where];
  return runWrangler({ cwd, configFile, command: "migrate", args, output: io.output });
}
