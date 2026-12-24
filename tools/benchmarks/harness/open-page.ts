// Opens a run's page in the browser.
import { spawn } from "node:child_process";

const openers: Partial<Record<NodeJS.Platform, string>> = { darwin: "open", linux: "xdg-open" };

/** Opens a file with the system's own command. A machine without one, or a browser, isn't an error. */
export function openPage(file: string): void {
  const opener = openers[process.platform];
  if (opener === undefined) return;
  const child = spawn(opener, [file], { stdio: "ignore", detached: true });
  child.once("error", () => {}); // no opener here: the run has printed the page's path
  child.unref();
}
