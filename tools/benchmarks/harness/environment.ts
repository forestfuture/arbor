// What a run ran on: the machine, Node, Postgres and its settings, the commit, and every contender's version.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { arch, cpus, platform, release, totalmem } from "node:os";
import type { ContenderModule } from "./contenders.ts";
import { withClient } from "./database.ts";

/** The hardware and system, with nothing that names the machine or its owner. */
export interface Machine {
  cpu: string;
  cores: number;
  memoryGb: number;
  system: string;
}

export interface Postgres {
  version: string;
  /** The settings that decide how fast it is. */
  settings: Record<string, string>;
}

export function machine(): Machine {
  return {
    cpu: cpus()[0]?.model ?? "unknown",
    // All of them, though hetzner.sh gives this process only half.
    cores: cpus().length,
    memoryGb: Math.round(totalmem() / 1024 ** 3),
    system: `${platform()} ${release()} ${arch()}`,
  };
}

/** The settings of speed a run records. Others can name the server's folders, users or machine. */
const speedSettings = [
  "effective_cache_size",
  "fsync",
  "full_page_writes",
  "jit",
  "max_parallel_workers_per_gather",
  "random_page_cost",
  "shared_buffers",
  "synchronous_commit",
  "TimeZone",
  "wal_level",
  "wal_sync_method",
  "work_mem",
];

export function postgres(url: string): Promise<Postgres> {
  return withClient(url, async (client) => {
    const { rows } = await client.query({
      text: "SELECT name, current_setting(name) AS value FROM pg_settings WHERE name = ANY($1) ORDER BY name",
      values: [[...speedSettings, "server_version"]],
    });
    const settings = Object.fromEntries(
      rows.map(({ name, value }) => [String(name), String(value)]),
    );
    const { server_version: version = "unknown", ...others } = settings;
    return { version, settings: others };
  });
}

/** The version each contender's own install has of each of its packages. */
export function versionsOf(
  contenders: readonly ContenderModule[],
): Record<string, Record<string, string>> {
  return Object.fromEntries(
    contenders.map(({ name, module, packages }) => [
      name,
      Object.fromEntries(
        packages.map((dependency) => {
          const manifest = new URL(`./node_modules/${dependency}/package.json`, module);
          const { version } = JSON.parse(readFileSync(manifest, "utf8")) as { version: string };
          return [dependency, version];
        }),
      ),
    ]),
  );
}

const git = (...args: string[]) =>
  execFileSync("git", args, {
    cwd: new URL(".", import.meta.url),
    encoding: "utf8",
  }).trim();

/** The commit checked out, and whether tracked files differ from it. */
export function commit(): { commit: string; hasChanges: boolean } {
  return {
    commit: git("rev-parse", "HEAD"),
    hasChanges: git("status", "--porcelain", "--untracked-files=no") !== "",
  };
}
