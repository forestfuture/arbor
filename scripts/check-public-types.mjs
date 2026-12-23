// Fails if a package's published type declarations expose library internals, or name a type in a
// signature that no entry exports, or if an app that emits declarations can't compile against them.
// Run after `vp run build`.
// Internals are marked `/** @internal */` and stripped (stripInternal in each src/tsconfig.json).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { emittedDeclarationErrors } from "./emitted-declarations.mjs";
import { unexportedTypes } from "./public-types.mjs";

/** Internal names that must never appear in the published types. */
const INTERNAL = [
  "OwnedCollection",
  "ResolvedAssociation",
  "resolveAssociation",
  "linkOf",
  "prepareModel",
  "QueryDescription",
  "RelationParts",
  "ofOwner",
  "applyScope",
  "requirePreloadable",
  "statementParts",
  "recordStatementParts",
  "comparisonParts",
  "RecordState",
  "CachedAssociation",
  "Executor",
  "CompiledSql",
  "clearErrors",
];

/** Each package's published declarations: the core's, then the adapters'. */
const files = ["index", "d1", "postgresql"].map(
  (name) => new URL(`../packages/arbor/dist/${name}.d.mts`, import.meta.url),
);
const problems = [];
for (const file of files) {
  const declarations = readFileSync(file, "utf8");
  const exposed = INTERNAL.filter((name) => new RegExp(`\\b${name}\\b`).test(declarations));
  for (const name of exposed) problems.push(`${name} in ${file.pathname.split("/packages/")[1]}`);

  // Relations come from db.model() and other Relations: no public constructor.
  const relation = /declare class Relation<[\s\S]*?\n\}/.exec(declarations)?.[0] ?? "";
  if (/^\s*constructor\(/m.test(relation)) problems.push("a public Relation constructor");
}

if (problems.length > 0) {
  console.error(`The published types expose internals: ${problems.join(", ")}`);
  process.exit(1);
}

// Every entry the package publishes, by its built file's name: "." is index, "./d1" is d1.
const dist = new URL("../packages/arbor/dist/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("../package.json", dist), "utf8"));
const entries = Object.keys(manifest.publishConfig.exports)
  .filter((path) => path !== "./package.json")
  .map((path) => (path === "." ? "index" : path.slice(2)));
const unexported = unexportedTypes(fileURLToPath(dist), entries);
for (const { type, usedBy, file } of unexported) {
  console.error(`${type} (${file}) is named by ${usedBy.join(", ")}, but no entry exports it`);
}
if (unexported.length > 0) {
  console.error("Export each from its entry, or tag it /** @unnamed */ if an app never names it.");
  process.exit(1);
}

// A database's entry is every one but these.
const others = new Set(["index", "adapter", "better-auth", "cli"]);
const failures = emittedDeclarationErrors(
  fileURLToPath(dist),
  manifest.publishConfig.exports,
  entries.filter((entry) => !others.has(entry)),
);
for (const { database, errors } of failures) {
  console.error(`An app on /${database} with declaration: true doesn't compile:\n${errors}`);
}
if (failures.length > 0) process.exit(1);
console.log(
  "The published types expose no internals and name only exported types, and a generated schema and its Models can emit theirs",
);
