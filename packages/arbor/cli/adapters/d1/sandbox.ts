// A sandbox of a project's local D1 (#107): a copy of Wrangler's local state in a folder of its own, removed when the console closes.
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OpenBinding } from "@forestfuture/arbor/cli";

/** A folder for a sandbox's local state, and how to remove it, once. */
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

/**
 * A copy of the local D1 databases in `state` (Wrangler's `.wrangler/state/v3`), each `.sqlite`
 * with its `-wal` and `-shm`, since a write can still be in the WAL. None yet means an empty copy.
 */
export function copyLocalState(state: string): SandboxFolder {
  const folder = sandboxFolder();
  const d1 = join(state, "d1");
  if (existsSync(d1)) cpSync(d1, join(folder.path, "d1"), { recursive: true });
  return folder;
}

/** The binding, opened on the sandbox's folder, which closing it removes. */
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
