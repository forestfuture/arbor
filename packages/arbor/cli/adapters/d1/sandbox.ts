// A sandbox of a project's local D1 (#107): a copy of Wrangler's local state in a folder of its own.
import { cpSync, existsSync } from "node:fs";
import { join } from "node:path";
import { sandboxFolder, type SandboxFolder } from "@forestfuture/arbor/cli";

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
