// The console's database: a mysql2 Pool on the database's url, or with `--remote` its remoteUrl, ended when the console closes.
import type { ChosenDatabase, OpenBinding } from "@forestfuture/arbor/cli";
import { mysql2Driver } from "./drivers.ts";
import { target } from "./targets.ts";

/**
 * A Pool on the chosen database, for the project's `connect`: the mysql2 this plugin loads is the
 * one the project's MySQL adapter imports, from the same install, and it talks as the adapter's own
 * connections do. Its url is what the binding's variable holds while the console runs. It's ended
 * when the console closes.
 */
export async function openDatabase(
  chosen: ChosenDatabase,
  { remote }: { remote: boolean },
): Promise<OpenBinding | string> {
  const reached = target(chosen, remote, "the console needs");
  if (typeof reached === "string") return reached;
  const mysql2 = mysql2Driver();
  if (typeof mysql2 === "string") return mysql2;
  const pool = mysql2.createPool({ uri: reached.url, charset: "utf8mb4", supportBigNumbers: true });
  return {
    binding: pool,
    variable: reached.url,
    description: reached.description,
    dispose: () => pool.end(),
  };
}
