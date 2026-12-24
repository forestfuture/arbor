// Installs what the benchmarks need, as `vp run bench:install` does after building Arbor: each contender's dependencies from the lockfile, Arbor as an app gets it, from its packed tarball, and the client Prisma generates.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const arbor = join(here, "../../packages/arbor");

function run(command: string, args: string[], cwd: string): void {
  execFileSync(command, args, {
    cwd,
    stdio: ["ignore", "ignore", "inherit"],
    env: {
      ...process.env,
      CHECKPOINT_DISABLE: "1", // no version check or telemetry from Prisma
      // Prisma would download a native engine that no lockfile pins, for its migrations, which
      // nothing here runs. It downloads none when this names a file, whatever the file is.
      PRISMA_SCHEMA_ENGINE_BINARY: fileURLToPath(import.meta.url),
    },
  });
}

/** Packs Arbor's build and unpacks it where each contender's imports find it, over any older one. */
function installArbor(contenders: readonly string[]): void {
  const scratch = mkdtempSync(join(tmpdir(), "arbor-pack-"));
  try {
    const tarball = join(scratch, "arbor.tgz");
    // prepack would build the package again, and the whole docs site.
    run("pnpm", ["pack", "--out", tarball, "--config.ignore-scripts=true"], arbor);
    for (const contender of contenders) {
      const installed = join(here, contender, "node_modules/@forestfuture/arbor");
      rmSync(installed, { recursive: true, force: true });
      mkdirSync(installed, { recursive: true });
      run("tar", ["-xzf", tarball, "-C", installed, "--strip-components=1"], here);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

run("pnpm", ["install", "--frozen-lockfile", "--ignore-scripts"], here);
installArbor(["contenders/arbor", "contenders/d1/arbor"]);
// Prisma 7 writes its client from its schema, where git ignores it.
for (const contender of ["contenders/prisma-7", "contenders/d1/prisma-7"]) {
  run("pnpm", ["exec", "prisma", "generate"], join(here, contender));
}
