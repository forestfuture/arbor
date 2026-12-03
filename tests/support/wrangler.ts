// Runs this repo's Wrangler for the tests, as a developer runs it in their app's folder, and bundles a fixture Worker with it as a deploy would.
import { execFileSync } from "node:child_process";
import { cpSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const wrangler = new URL("../../node_modules/.bin/wrangler", import.meta.url).pathname;

/** Runs Wrangler in `cwd`, with `env` added to the environment; what it printed. */
export function runWrangler(cwd: string, args: string[], env: Record<string, string> = {}): string {
  return execFileSync(wrangler, args, { cwd, env: { ...process.env, ...env }, encoding: "utf8" });
}

/** The compatibility settings of the fixture Workers on the packed package: mysql2 and `withDatabase` need Node's APIs. */
export const workerCompatibility = { date: "2026-01-01", flags: ["nodejs_compat"] };

/**
 * The fixture Worker in `fixture` (its `worker.ts`), copied into `app` and bundled there by
 * Wrangler's own build as a deploy is, without uploading it: the path of the bundled module.
 */
export function bundleWorker(app: string, fixture: string, name: string): string {
  cpSync(fixture, app, { recursive: true });
  const config = {
    name,
    main: "worker.ts",
    compatibility_date: workerCompatibility.date,
    compatibility_flags: workerCompatibility.flags,
  };
  writeFileSync(join(app, "wrangler.jsonc"), JSON.stringify(config));
  runWrangler(app, ["deploy", "--dry-run", "--outdir", join(app, "bundle")]);
  return join(app, "bundle/worker.js");
}
