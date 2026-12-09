// The console's database: the file its entry's `path` names, or with `--sandbox` a copy of it (#107), for the project's own `connect` to open with the app's driver; never one that isn't there yet.
import { join } from "node:path";
import {
  discardedOnClose,
  sandboxFolder,
  type ChosenDatabase,
  type OpenBinding,
} from "@forestfuture/arbor/cli";
import { openFile } from "./connection.ts";
import { existingFile, type DatabaseFile } from "./file.ts";

/**
 * The chosen database's file, as the project's `connect` takes it, with the entry's driver when it
 * names one, so values bind as they do in the app; or why it can't be opened. A missing file is
 * refused, not created empty. The binding's variable holds its path while the console runs. The
 * library keeps the file open for the life of the process.
 */
export async function openDatabase(chosen: ChosenDatabase): Promise<OpenBinding | string> {
  const file = existingFile(chosen);
  if (typeof file === "string") return file;
  return openedAt(chosen, file, file.path);
}

/** The database at `path`, described as the chosen one's file. */
function openedAt(chosen: ChosenDatabase, file: DatabaseFile, path: string): OpenBinding {
  const { driver } = chosen.entry;
  return {
    binding: path,
    variable: path,
    ...(typeof driver === "string" && { connectOptions: { driver } }),
    description: `Local database ${chosen.binding} (${file.shown})`,
    dispose: async () => {},
  };
}

/**
 * A sandbox of the chosen database (#107): a copy of its file that SQLite writes with `VACUUM
 * INTO`, so a write landing meanwhile can't tear it, in a folder of its own that closing removes.
 */
export async function openSandbox(chosen: ChosenDatabase): Promise<OpenBinding | string> {
  const file = existingFile(chosen);
  if (typeof file === "string") return file;
  const folder = sandboxFolder();
  const copy = join(folder.path, "sandbox.sqlite3");
  try {
    const source = openFile(file.path, { readOnly: true });
    try {
      source.prepare("VACUUM INTO ?").run(copy);
    } finally {
      source.close();
    }
  } catch (error) {
    return discardedOnClose(`Couldn't copy ${file.shown}: ${(error as Error).message}`, folder);
  }
  return discardedOnClose(openedAt(chosen, file, copy), folder);
}
