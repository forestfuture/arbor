// The PostgreSQL adapter's plugin for the `arbor` command (#285), which the command imports itself (#301).
import { dirname, join } from "node:path";
import type { CliAdapter } from "@forestfuture/arbor/cli";
import { readDatabases } from "./config.ts";
import { init } from "./init.ts";
import { migrate } from "./migrate.ts";
import { remoteTarget } from "./targets.ts";
import { migration } from "./migration.ts";
import { openDatabase } from "./open.ts";
import { readLocalSchema } from "./schema.ts";

/** Postgres, as the command line sees it: `arbor.jsonc`'s databases, their schema and migrations, and `pg`. */
export const cli: CliAdapter = {
  name: "postgresql",
  init,
  databases: readDatabases,
  readSchema: readLocalSchema,
  migration,
  remote: (chosen) => remoteTarget(chosen),
  // Ignored wherever node_modules is, with no line of its own in .gitignore.
  stateFolder: ({ configFile }) => join(dirname(configFile), "node_modules/.cache/arbor"),
  open: async (_cwd, chosen, options) =>
    options.sandbox
      ? "--sandbox isn't available on PostgreSQL yet (#833)"
      : openDatabase(chosen, options),
  migrate,
};
