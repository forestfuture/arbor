// The built package as an app installs it: its packed tarball, unpacked into a folder outside the repo, for the tests that run the published files (workerd, Bun).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { scratchDirs } from "./scratch.ts";

const pkg = new URL("../../packages/arbor/", import.meta.url).pathname;

/** The folder of `name`, an optional peer dependency the package's own devDependencies install. */
function peerFolder(name: string): string {
  const manifest = createRequire(join(pkg, "package.json")).resolve(`${name}/package.json`);
  return realpathSync(join(manifest, ".."));
}

/**
 * A folder outside the repo holding the packed package in its node_modules, as an app installs
 * it, so nothing the app imports can come from the workspace's sources, and each of `peers`, an
 * optional peer dependency such as `mysql2`, linked from the workspace's own install as an app
 * adds it. Needs `vp run build`.
 */
export function installPacked(
  scratch: ReturnType<typeof scratchDirs>,
  prefix: string,
  peers: readonly string[] = [],
): string {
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
  for (const peer of peers) symlinkSync(peerFolder(peer), join(app, "node_modules", peer), "dir");
  return app;
}
