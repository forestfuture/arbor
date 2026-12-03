// The Bun that tools/bun pins, for the tests that run the packed package under it: its binary, and an app run with it that prints what it did as JSON.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

const bun = new URL("../../tools/bun/node_modules/.bin/bun", import.meta.url).pathname;

/** The pinned Bun, or an error saying how to install it. */
export function pinnedBun(): string {
  if (!existsSync(bun)) {
    throw new Error("The pinned Bun isn't installed: run `pnpm install` in tools/bun first.");
  }
  return bun;
}

/** The pinned Bun's version, as `bun --version` prints it. */
export function pinnedBunVersion(): string {
  return execFileSync(pinnedBun(), ["--version"], { encoding: "utf8" }).trim();
}

/**
 * Runs `file` in `app` under the pinned Bun, with `env` added to the environment, and reads what
 * it printed as JSON. A timeout fails an app that never exits, rather than hanging the run.
 */
export function runBunApp(
  app: string,
  file: string,
  env: Record<string, string>,
): Record<string, unknown> {
  const output = execFileSync(pinnedBun(), [file], {
    cwd: app,
    env: { ...process.env, ...env },
    encoding: "utf8",
    timeout: 60_000,
  });
  return JSON.parse(output) as Record<string, unknown>;
}
