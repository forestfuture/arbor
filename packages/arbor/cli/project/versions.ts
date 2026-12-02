// Each migration's version, the number its name starts with, which the runner records: as a number, so `01_…` and `1_…` share one; and the files applied versions are from.
import { readdirSync } from "node:fs";
import { byVersion } from "./migrations.ts";

/**
 * Each migration's version, by its file, in the order they're applied; or why one has none, or
 * shares its version with another, which `migrate` and the schema both refuse.
 */
export function versionsOf(files: readonly string[]): Map<string, string> | string {
  const versions = new Map<string, string>();
  const seen = new Map<string, string>();
  for (const file of [...files].sort(byVersion)) {
    const digits = /^(\d+)/.exec(file)?.[1];
    if (digits === undefined) {
      return `${file} has no version: start its name with one, as the generators do (20261108090503_create_products.sql)`;
    }
    const version = BigInt(digits).toString();
    const other = seen.get(version);
    if (other !== undefined) {
      return `${other} and ${file} have the same version, ${version}; give one a version of its own`;
    }
    seen.set(version, file);
    versions.set(file, version);
  }
  return versions;
}

/** Versions in the order they're applied: as numbers, which text can hold past 2^53. */
function byNumber(a: string, b: string): number {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * Each applied version as the migration file it's from, in the order they were applied, so they
 * compare with the folder's; a version no file has (one from another branch) stays as it is. Or
 * why the folder's files have no versions to match, which `migrate` refuses too.
 */
export function appliedFiles(applied: readonly string[], dir: string): string[] | string {
  const versions = [...applied].sort(byNumber);
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith(".sql"));
  } catch {
    return versions;
  }
  const byFile = versionsOf(names);
  if (typeof byFile === "string") return byFile;
  const files = new Map([...byFile].map(([file, version]) => [version, file]));
  return versions.map((version) => files.get(version) ?? version);
}
