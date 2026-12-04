// A standalone guide page's project (site/snippets/pages/<page>/), and the schema `arbor schema` generates from its migrated local D1.
import { runSchema } from "../../packages/arbor/cli/schema/command.ts";
import { migrateLocalD1 } from "./local-d1.ts";

/** The guide pages laid out as docs/agents/docs-pages.md says, by their project's folder name. */
export const standalonePages = [
  "testing",
  "logging",
  "untrusted-input",
  "shared-behavior",
  "custom-types",
  "errors",
  "connecting",
  "batches",
  "callbacks",
  "validations",
  "persistence",
  "associations",
  "touching",
  "optimistic-locking",
  "read-only",
  "counter-caches",
  "autosaving",
  "preloading",
  "models",
  "serialization",
  "passwords-and-tokens",
  "change-tracking",
  "enums",
  "attribute-types",
  "querying",
  "conditions",
  "through-associations",
  "ordering-and-pagination",
  "batch-iteration",
  "calculations",
  "scopes",
  "joins",
  "raw-statements",
  "better-auth",
];

/** A page's project folder. */
export const pageProject = (page: string) =>
  new URL(`../../site/snippets/pages/${page}/`, import.meta.url);

/** What `arbor schema --check` exits with, its local D1 migrated first, and what it prints, in `cwd`. */
export async function checkSchema(cwd: string) {
  await migrateLocalD1(cwd);
  const said: string[] = [];
  const code = await runSchema({ cwd, check: true }, (line) => said.push(line));
  return { code, said: said.join("\n") };
}
