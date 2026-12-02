// Reads the schema of a project's local D1, the one `wrangler d1 migrations apply --local` migrates, opened as the console opens it.
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ChosenDatabase, SchemaOptions, SchemaResult } from "@forestfuture/arbor/cli";
import { localState, openLocalBinding } from "./binding.ts";
import { queryOn, schemaOn, type D1Reading } from "./schema.ts";

/** A read that failed, saying why. */
const failed = (error: string): SchemaResult => ({ ok: false, errors: [error] });

/**
 * The tables of the chosen database's local D1, and the migrations it has applied; or why they
 * can't be read. With no local D1s at all, nothing is opened, so no empty one is made.
 */
export async function readLocalSchema(
  cwd: string,
  chosen: ChosenDatabase,
  { migrationsTable }: SchemaOptions,
): Promise<SchemaResult> {
  if (!existsSync(join(localState(chosen), "d1"))) {
    return failed(
      `${chosen.binding} has no local database in .wrangler/state: run \`arbor migrate\` first`,
    );
  }
  const opened = await openLocalBinding(cwd, chosen, "schema");
  if (typeof opened === "string") return failed(opened);
  try {
    return await schemaOn(queryOn(opened.binding as D1Reading), migrationsTable);
  } catch (error) {
    return failed(`Couldn't read ${chosen.binding}'s local database: ${(error as Error).message}`);
  } finally {
    await opened.dispose();
  }
}
