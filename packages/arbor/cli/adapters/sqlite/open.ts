// The console's database: the file its entry's `path` names, for the project's own `connect` to open with the app's driver; never one that isn't there yet.
import type { ChosenDatabase, OpenBinding } from "@forestfuture/arbor/cli";
import { existingFile } from "./file.ts";

/**
 * The chosen database's file, as the project's `connect` takes it, with the entry's driver when it
 * names one, so values bind as they do in the app; or why it can't be opened. A missing file is
 * refused, not created empty. The binding's variable holds its path while the console runs. The
 * library keeps the file open for the life of the process.
 */
export async function openDatabase(chosen: ChosenDatabase): Promise<OpenBinding | string> {
  const file = existingFile(chosen);
  if (typeof file === "string") return file;
  const { driver } = chosen.entry;
  return {
    binding: file.path,
    variable: file.path,
    ...(typeof driver === "string" && { connectOptions: { driver } }),
    description: `Local database ${chosen.binding} (${file.shown})`,
    dispose: async () => {},
  };
}
