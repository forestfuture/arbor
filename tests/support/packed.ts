// The built package as an app installs it: its packed tarball, unpacked into a folder outside the repo, for the tests that run the published files (workerd, Bun).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { scratchDirs } from "./scratch.ts";

const pkg = new URL("../../packages/arbor/", import.meta.url).pathname;

/**
 * A folder outside the repo holding the packed package in its node_modules, as an app installs
 * it, so nothing the app imports can come from the workspace's sources. Needs `vp run build`.
 */
export function installPacked(scratch: ReturnType<typeof scratchDirs>, prefix: string): string {
  if (!existsSync(join(pkg, "dist/index.mjs"))) {
    throw new Error("The package isn't built: run `vp run build` first.");
  }
  const app = scratch(prefix, true);
  const tarball = join(app, "arbor.tgz");
  execFileSync("pnpm", ["pack", "--out", tarball, "--config.ignore-scripts=true"], {
    cwd: pkg,
    stdio: "pipe",
  });
  const installed = join(app, "node_modules/@forestfuture/arbor");
  mkdirSync(installed, { recursive: true });
  execFileSync("tar", ["-xzf", tarball, "-C", installed, "--strip-components=1"]);
  return app;
}
