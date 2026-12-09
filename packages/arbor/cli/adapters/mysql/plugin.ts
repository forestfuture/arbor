// The /mysql adapter's plugin for the `arbor` command (#700), which the command imports itself.
import { dirname, join } from "node:path";
import type { CliAdapter } from "@forestfuture/arbor/cli";
import { readDatabases } from "./config.ts";
import { init } from "./init.ts";
import { migrate } from "./migrate.ts";
import { migration } from "./migration.ts";
import { openDatabase } from "./open.ts";
import { readLocalSchema } from "./schema.ts";
import { remoteTarget } from "./targets.ts";

/** MySQL and MariaDB, as the command line sees them: `arbor.jsonc`'s databases, and mysql2. */
export const cli: CliAdapter = {
  name: "mysql",
  init,
  databases: readDatabases,
  readSchema: readLocalSchema,
  migration,
  remote: (chosen) => remoteTarget(chosen),
  // Ignored wherever node_modules is, with no line of its own in .gitignore.
  stateFolder: ({ configFile }) => join(dirname(configFile), "node_modules/.cache/arbor"),
  open: async (_cwd, chosen, options) =>
    options.sandbox
      ? "--sandbox isn't available on MySQL yet (#833)"
      : openDatabase(chosen, options),
  migrate,
};
