// Runs one of the benchmarks' scripts with stand-ins for the commands it calls.
import { spawn } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { onTestFinished, type TestContext } from "vite-plus/test";

/**
 * Starts `tools/benchmarks/<script>` with only `programs` and the system's own commands on its PATH.
 * Each program is shell code, which can write what it's called with to `$LOG`. `folder` holds them.
 */
export function startWithStandIns({
  script,
  options,
  programs,
  folder,
  env,
  onFinished = onTestFinished,
}: {
  script: string;
  options: string[];
  programs: Record<string, string>;
  folder: string;
  env: NodeJS.ProcessEnv;
  /** The test's own, for one that runs beside others. */
  onFinished?: TestContext["onTestFinished"];
}) {
  const log = join(folder, "calls");
  writeFileSync(log, "");
  for (const [name, code] of Object.entries(programs)) {
    writeFileSync(join(folder, name), `#!/bin/sh\n${code}\n`);
    chmodSync(join(folder, name), 0o755);
  }
  const path = fileURLToPath(new URL(`../../tools/benchmarks/${script}`, import.meta.url));
  const child = spawn(process.execPath, [path, ...options], {
    env: {
      ...env,
      LOG: log,
      PATH: [folder, dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter),
    },
  });
  onFinished(() => void child.kill("SIGKILL"));
  let output = "";
  let errors = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (errors += chunk));
  const ended = new Promise<{ code: number | null; output: string; errors: string }>((resolve) => {
    child.once("close", (code) => resolve({ code, output, errors }));
  });
  const calls = () =>
    readFileSync(log, "utf8")
      .split("\n")
      .filter((call) => call !== "");
  return { child, ended, calls, output: () => output, errors: () => errors };
}
