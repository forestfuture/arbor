// Whether a project's `.gitignore` keeps a file out of git, read as git reads its patterns, and the lines `init` adds to it for a database's file when nothing there does.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { IgnoredFile } from "../adapter.ts";
import { written, type Step } from "../plan.ts";

/** One pattern of a `.gitignore`: what it matches, whether it takes a path back out, and whether only folders. */
interface Rule {
  pattern: RegExp;
  negated: boolean;
  foldersOnly: boolean;
}

/** A glob's characters as a regular expression's: `**` across folders, `*` and `?` within one. */
function globSource(glob: string): string {
  return glob
    .split(/(\*\*\/|\/\*\*$|\*\*|\*|\?|\[[^[\]]*\])/)
    .map((part, index) => (index % 2 === 0 ? part.replace(/[.+^${}()|\\]/g, "\\$&") : wild(part)))
    .join("");
}

/** A wildcard's regular expression: two stars across folders, one star or `?` within a name, a class as it is. */
function wild(part: string): string {
  if (part === "**/") return "(?:.*/)?";
  if (part === "/**") return "/.*";
  if (part === "**") return ".*";
  if (part === "*") return "[^/]*";
  return part === "?" ? "[^/]" : part.replace(/^\[!/, "[^");
}

/** A line as a rule; none for a blank line or a comment. */
function ruleOf(line: string): Rule | undefined {
  let text = line.trimEnd();
  if (text === "" || text.startsWith("#")) return undefined;
  const negated = text.startsWith("!");
  if (negated) text = text.slice(1);
  const foldersOnly = text.endsWith("/");
  if (foldersOnly) text = text.slice(0, -1);
  // A slash before the end anchors it to the file's folder; with none it matches at any depth.
  const anchored = text.includes("/");
  const body = globSource(text.replace(/^\//, ""));
  return { pattern: new RegExp(`^${anchored ? "" : "(?:.*/)?"}${body}$`), negated, foldersOnly };
}

/** Whether the last rule matching `path` ignores it: a folder's rules count only for folders. */
function isIgnoredByLast(rules: readonly Rule[], path: string, isFolder: boolean): boolean {
  const last = rules.findLast((rule) => (isFolder || !rule.foldersOnly) && rule.pattern.test(path));
  return last !== undefined && !last.negated;
}

/**
 * Whether `.gitignore`'s text ignores `file`, a path from its folder: the file itself, or a folder
 * it's in, which git never looks inside, so no later line takes the file back out.
 */
export function isIgnored(text: string, file: string): boolean {
  const rules = text.split(/\r?\n/).flatMap((line) => ruleOf(line) ?? []);
  const parts = file.split("/");
  const folders = parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join("/"));
  return (
    folders.some((folder) => isIgnoredByLast(rules, folder, true)) ||
    isIgnoredByLast(rules, file, false)
  );
}

/**
 * The `.gitignore` in `dir` with a line added for each file it doesn't ignore yet, said; none when
 * it ignores them all.
 */
export function ignoreSteps(dir: string, files: readonly IgnoredFile[]): Step[] {
  const path = join(dir, ".gitignore");
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  const lines = [
    ...new Set(files.filter((file) => !isIgnored(text, file.path)).map((file) => file.line)),
  ];
  if (lines.length === 0) return [];
  const before = text === "" || text.endsWith("\n") ? text : `${text}\n`;
  const source = `${before}${lines.map((line) => `${line}\n`).join("")}`;
  return [written({ path, source }, `Added ${lines.join(", ")} to .gitignore`)];
}
