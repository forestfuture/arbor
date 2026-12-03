// What the Bun fixture apps (app.ts, mysql-app.ts) share: whether a step failed with a unique key's error.
import { RecordNotUnique } from "@forestfuture/arbor";

/** Whether `run` failed with RecordNotUnique: a unique key's failure, as the library reads it. */
export async function isRefusedAsNotUnique(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return false;
  } catch (error) {
    return error instanceof RecordNotUnique;
  }
}
