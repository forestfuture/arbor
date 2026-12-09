// A console sandbox's folder (#107): a fresh one in the OS temp folder for an adapter's copy of a database, removed when the console closes, the process exits, or a signal ends it.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OpenBinding } from "../adapter.ts";

/** A folder for a sandbox's copy of a database, and how to remove it. */
export interface SandboxFolder {
  path: string;
  remove: () => void;
  /** Says the copy is open: from then on Ctrl-C belongs to the session, which stops a line with it. */
  opened: () => void;
}

/**
 * The signals that end the process without its `exit` event: a closed terminal (which Windows
 * can't send) and `kill`. Ctrl-C is caught only until the copy is open.
 */
const endingSignals: readonly NodeJS.Signals[] =
  process.platform === "win32" ? ["SIGTERM"] : ["SIGTERM", "SIGHUP"];

/**
 * A new, empty folder in the OS temp folder, removed when the process exits, or when a signal ends
 * it, if nothing removed it first: a copy of a remote database is real data, and a signal can
 * arrive while it's being exported, before anything else handles one.
 */
export function sandboxFolder(): SandboxFolder {
  const path = mkdtempSync(join(tmpdir(), "arbor-sandbox-"));
  const opened = () => void process.off("SIGINT", onSignal);
  const remove = () => {
    process.off("exit", remove);
    for (const signal of endingSignals) process.off(signal, onSignal);
    opened();
    rmSync(path, { recursive: true, force: true });
  };
  // Removes the folder, then sends the signal again, so the process ends as it would have.
  function onSignal(signal: NodeJS.Signals) {
    remove();
    process.kill(process.pid, signal);
  }
  process.once("exit", remove);
  for (const signal of [...endingSignals, "SIGINT"] as const) process.once(signal, onSignal);
  return { path, remove, opened };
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
  folder.opened();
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
