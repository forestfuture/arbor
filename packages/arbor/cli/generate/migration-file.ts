// A generated migration's file name: a UTC timestamp, then its name; and refusing one its database's migrations pattern wouldn't match.
import { relative } from "node:path";
import { underscore } from "../../src/naming.ts";
import { leadingNumber } from "../project/migrations.ts";
import { shown, slashed } from "../project/paths.ts";
import type { Target } from "../project/targets.ts";

/** `20261108090503`: the UTC second, as 14 digits. */
function stamp(now: Date): number {
  return Number(now.toISOString().slice(0, 19).replaceAll(/\D/g, ""));
}

/**
 * The next migration's file name: the current UTC second as its version, or one past the highest
 * version there when that's later, so two written in one second stay in order. Files numbered
 * `0001_…` sort before it, on every adapter.
 */
export function migrationFileName(existing: readonly string[], name: string, now: Date): string {
  const highest = Math.max(0, ...existing.map(leadingNumber).filter(Number.isFinite));
  const version = Math.max(stamp(now), highest + 1);
  return `${String(version).padStart(14, "0")}_${underscore(name)}.sql`;
}

/** Only migrations a database's pattern matches are applied, so refuse any other file. */
export function patternRefusal(cwd: string, target: Target, path: string): string | undefined {
  const pattern = target.database.migrationsPattern;
  const relativePath = slashed(relative(target.configDir, path));
  if (
    pattern === undefined ||
    process.getBuiltinModule("node:path").matchesGlob(relativePath, pattern)
  ) {
    return undefined;
  }
  return (
    `${shown(cwd, path)} wouldn't match ${target.adapter.patternSetting ?? "the pattern"} ` +
    `(${pattern}) in ${shown(cwd, target.configFile)}, so it wouldn't be applied; write ` +
    "the migration with your migration tool instead"
  );
}
