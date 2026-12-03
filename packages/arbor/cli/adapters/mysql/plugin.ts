// The /mysql adapter's plugin for the `arbor` command (#700), which the command imports itself.
import { dirname, join } from "node:path";
import type { CliAdapter } from "@forestfuture/arbor/cli";
import { readDatabases } from "./config.ts";
import { init } from "./init.ts";
import { readLocalSchema } from "./schema.ts";
import { remoteTarget } from "./targets.ts";

/** What the plugin doesn't do yet. */
const notYet = "arbor's /mysql plugin can't do this yet";

/** MySQL and MariaDB, as the command line sees them: `arbor.jsonc`'s databases, and mysql2. */
export const cli: CliAdapter = {
  name: "mysql",
  init,
  databases: readDatabases,
  readSchema: readLocalSchema,
  migration: () => ({ ok: false, error: notYet }),
  remote: (chosen) => remoteTarget(chosen),
  // Ignored wherever node_modules is, with no line of its own in .gitignore.
  stateFolder: ({ configFile }) => join(dirname(configFile), "node_modules/.cache/arbor"),
  open: async () => notYet,
  migrate: async (_cwd, _chosen, _options, io) => {
    io.output(`${notYet}\n`);
    return 1;
  },
};
