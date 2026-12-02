// The console's database: a `pg` Pool on the database's url, or with `--remote` its remoteUrl, ended when the console closes.
import type { ChosenDatabase, OpenBinding } from "@forestfuture/arbor/cli";
import { pgDriver } from "./drivers.ts";
import { target } from "./targets.ts";

/**
 * A Pool on the chosen database, for the project's `connect`: the `pg` this plugin imports is the
 * one the project's PostgreSQL adapter imports, from the same install. Its url is what the binding's
 * variable holds while the console runs. It's ended when the console closes.
 */
export async function openDatabase(
  chosen: ChosenDatabase,
  { remote }: { remote: boolean },
): Promise<OpenBinding | string> {
  const reached = target(chosen, remote, "the console needs");
  if (typeof reached === "string") return reached;
  const pg = pgDriver();
  if (typeof pg === "string") return pg;
  const pool = new pg.Pool({ connectionString: reached.url });
  pool.on("error", () => {});
  return {
    binding: pool,
    variable: reached.url,
    description: reached.description,
    dispose: () => pool.end(),
  };
}
