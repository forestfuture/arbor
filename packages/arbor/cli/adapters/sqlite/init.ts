// What `arbor init` writes on /sqlite, only when `--adapter sqlite` names it: `DATABASE_URL` on the default file, better-sqlite3 when the app depends on it, and the file kept out of git.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { InitResult } from "@forestfuture/arbor/cli";
import { defaultPath } from "./file.ts";

/** Whether the `package.json` in `dir` depends on better-sqlite3, as a dependency or a dev one. */
function hasBetterSqlite3(dir: string): boolean {
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as typeof manifest;
  } catch {
    return false;
  }
  return ["dependencies", "devDependencies"].some((key) => {
    const listed = manifest[key];
    return typeof listed === "object" && listed !== null && "better-sqlite3" in listed;
  });
}

/**
 * `DATABASE_URL` on `storage/development.sqlite3`, noted as a default, with better-sqlite3 as its
 * driver, noted, when `package.json` depends on it; and `/storage/*.sqlite3*` for `.gitignore`,
 * which covers WAL's `-wal` and `-shm` files too. Nothing unless `--adapter` named /sqlite: a
 * project may install better-sqlite3 for its tests on another adapter.
 */
export function init(dir: string, named: boolean): InitResult {
  if (!named) return undefined;
  const betterSqlite3 = hasBetterSqlite3(dir);
  const pathNote = `DATABASE_URL's path is the default, ${defaultPath}; change it to keep the file elsewhere`;
  const driverNote =
    "DATABASE_URL's driver is better-sqlite3, since package.json depends on it; remove it to use node:sqlite";
  return {
    databases: {
      DATABASE_URL: betterSqlite3
        ? { path: defaultPath, driver: "better-sqlite3" }
        : { path: defaultPath },
    },
    notes: { DATABASE_URL: betterSqlite3 ? [pathNote, driverNote] : pathNote },
    gitignore: { DATABASE_URL: { path: defaultPath, line: "/storage/*.sqlite3*" } },
  };
}
