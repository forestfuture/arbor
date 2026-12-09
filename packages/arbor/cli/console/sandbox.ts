// A console sandbox's folder (#107): a fresh one in the OS temp folder for an adapter's copy of a database, removed when the console closes or the process exits.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OpenBinding } from "../adapter.ts";

/** A folder for a sandbox's copy of a database, and how to remove it. */
export interface SandboxFolder {
  path: string;
  remove: () => void;
}

/** A new, empty folder in the OS temp folder, removed when the process exits if nothing removed it first. */
export function sandboxFolder(): SandboxFolder {
  const path = mkdtempSync(join(tmpdir(), "arbor-sandbox-"));
  const remove = () => {
    process.off("exit", remove);
    rmSync(path, { recursive: true, force: true });
  };
  process.once("exit", remove);
  return { path, remove };
}

/** The binding, opened on a copy in the sandbox's folder, which closing it removes; the folder goes now when it couldn't be opened. */
export function discardedOnClose(
  opened: OpenBinding | string,
  folder: SandboxFolder,
): OpenBinding | string {
  if (typeof opened === "string") {
    folder.remove();
    return opened;
  }
  return {
    ...opened,
    dispose: async () => {
      try {
        await opened.dispose();
      } finally {
        folder.remove();
      }
    },
  };
}
