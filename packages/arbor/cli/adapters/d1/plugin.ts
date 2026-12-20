// The D1 adapter's plugin for the `arbor` command (#278), which the command imports itself (#301).
import { dirname, join } from "node:path";
import { sqliteMigration, type CliAdapter } from "@forestfuture/arbor/cli";
import { openLocalBinding, openLocalSandbox, openRemoteBinding } from "./binding.ts";
import { readDatabases } from "./databases.ts";
import { openRemoteSandbox } from "./remote-sandbox.ts";
import { init } from "./init.ts";
import { migrate } from "./migrate.ts";
import { remoteTarget } from "./remote.ts";
import { readLocalSchema } from "./local-schema.ts";

/** D1, as the command line sees it: Wrangler's config and migrations, SQLite's schema, and its bindings. */
export const cli: CliAdapter = {
  name: "d1",
  patternSetting: "migrations_pattern",
  readsDatetimeStorage: true,
  init,
  databases: readDatabases,
  readSchema: readLocalSchema,
  migration: sqliteMigration,
  remote: (chosen, use) => remoteTarget(chosen, use),
  // Wrangler's own folder of local state, which Wrangler projects ignore.
  stateFolder: ({ configFile }) => join(dirname(configFile), ".wrangler"),
  open: (cwd, chosen, { remote, sandbox }) => {
    if (remote) return sandbox ? openRemoteSandbox(cwd, chosen) : openRemoteBinding(cwd, chosen);
    return sandbox ? openLocalSandbox(cwd, chosen) : openLocalBinding(cwd, chosen);
  },
  migrate,
};
