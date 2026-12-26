// Keeps a Mac from going to sleep by itself while a script runs that must clean up something it rents or deploys.
import { spawn } from "node:child_process";

/** Until this process ends, unless the lid is closed. Elsewhere, and if it can't start, that's left to the user. */
export function keepAwake(): void {
  if (process.platform !== "darwin") return;
  spawn("caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" })
    .on("error", () => {})
    .unref();
}
