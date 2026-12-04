// Each published tarball holds exactly its files; each entry's build imports only what it may (an
// adapter only its own driver, the Better Auth entry only Better Auth and the core's chunks); the
// drivers are optional peers; and llms-full.txt names each page's source and links none
// relatively. Run with `vp run check:package`, after `vp run build` and `vp run docs:build` (as
// CI does): it packs what's built, skipping `prepack`.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

/** Each package's files, a shared chunk's name standing for every chunk Rolldown names by hash. */
const expected = {
  arbor: [
    "LICENSE",
    "README.md",
    "config-schema.json",
    "dist/<chunk>.d.mts",
    "dist/<chunk>.mjs",
    "dist/adapter.d.mts",
    "dist/adapter.mjs",
    "dist/better-auth.d.mts",
    "dist/better-auth.mjs",
    "dist/cli.d.mts",
    "dist/cli.mjs",
    "dist/command.d.mts",
    "dist/command.mjs",
    "dist/d1.d.mts",
    "dist/d1.mjs",
    "dist/index.d.mts",
    "dist/index.mjs",
    "dist/mysql.d.mts",
    "dist/mysql.mjs",
    "dist/postgresql.d.mts",
    "dist/postgresql.mjs",
    "dist/sqlite.d.mts",
    "dist/sqlite.mjs",
    "llms-full.txt",
    "package.json",
    "skills/arbor/SKILL.md",
  ],
};

const root = new URL("..", import.meta.url).pathname;
/** Sorts as the expected lists are written: by code point, uppercase first. */
const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

execFileSync("node", [new URL("pack-docs.mjs", import.meta.url).pathname], { stdio: "inherit" });
for (const [name, files] of Object.entries(expected)) {
  const output = execFileSync(
    "pnpm",
    ["--dir", `packages/${name}`, "pack", "--dry-run", "--json", "--config.ignore-scripts=true"],
    { cwd: root, encoding: "utf8" },
  );
  const packed = JSON.parse(output).files.map((file) => file.path);
  const named = [
    ...new Set(packed.map((path) => path.replace(/^dist\/[\w-]+-[\w-]{8}\./, "dist/<chunk>."))),
  ];
  if (JSON.stringify(named.sort(byCodePoint)) !== JSON.stringify(files)) {
    fail(
      `${name}'s tarball changed.\nExpected: ${files.join(", ")}\nPacked:   ${named.join(", ")}`,
    );
  }
  console.log(`${name}'s tarball holds exactly: ${named.join(", ")}`);
}

// The adapters' drivers are the app's: optional peer dependencies, imported by name, never bundled
// (#301). A Worker on D1 bundles none of them, since only the PostgreSQL entry imports pg and only the MySQL entry mysql2, and
// the SQLite entry loads better-sqlite3 by name at runtime, only when a driver names it (#693).
const dist = new URL("../packages/arbor/dist/", import.meta.url);
const built = Object.fromEntries(
  readdirSync(dist)
    .filter((file) => file.endsWith(".mjs"))
    .map((file) => [file, readFileSync(new URL(file, dist), "utf8")]),
);
for (const [file, text] of Object.entries(built)) {
  if (/class Client extends/.test(text)) fail(`${file} bundles pg`);
  if (/better_sqlite3\.node/.test(text)) fail(`${file} bundles better-sqlite3`);
  if (/class PoolConnection extends/.test(text)) fail(`${file} bundles mysql2`);
}
/** What a built file imports, by the names it writes: `./chunk.mjs` or a package. */
function importsOf(file) {
  const statements =
    /^(?:import|export)\b[^;"]*?(?:\bfrom\s*)?"([^"]+)"|\bimport\(\s*"([^"]+)"\s*\)/gm;
  return [...built[file].matchAll(statements)].map(([, from, loaded]) => from ?? loaded);
}
/** The chunks a file loads, itself included, with those they load. */
function chunksOf(file, seen = new Set()) {
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const name of importsOf(file)) {
    if (name.startsWith("./")) chunksOf(name.slice(2), seen);
  }
  return seen;
}
/** The packages a file imports by name, with those of every chunk it loads. */
function packagesOf(file) {
  const names = [...chunksOf(file)].flatMap(importsOf);
  return new Set(names.filter((name) => !name.startsWith(".")));
}
const outside = (file) => [...packagesOf(file)].filter((name) => name !== "cloudflare:workers");
if (outside("d1.mjs").length > 0) fail(`dist/d1.mjs reaches ${outside("d1.mjs").join(", ")}`);
// node:sqlite is loaded at runtime with process.getBuiltinModule, and better-sqlite3 with
// createRequire, never imported.
if (outside("sqlite.mjs").length > 0) {
  fail(`dist/sqlite.mjs reaches ${outside("sqlite.mjs").join(", ")}`);
}
if (outside("mysql.mjs").join() !== "mysql2/promise") {
  fail(`dist/mysql.mjs reaches ${outside("mysql.mjs").join(", ")}, not mysql2 alone`);
}
if (outside("postgresql.mjs").join() !== "pg") {
  fail(`dist/postgresql.mjs reaches ${outside("postgresql.mjs").join(", ")}, not pg alone`);
}
// The Better Auth entry runs on Workers, Node and Bun (#751): it loads Better Auth and the core's
// chunks, never a Node API or the command's code, which createSchema imports only when it runs, by
// a name a bundler doesn't follow.
const core = new Set([...chunksOf("index.mjs"), ...chunksOf("adapter.mjs")]);
const beyondCore = [...chunksOf("better-auth.mjs")].filter(
  (chunk) => chunk !== "better-auth.mjs" && !core.has(chunk),
);
if (beyondCore.length > 0) {
  fail(`dist/better-auth.mjs loads ${beyondCore.join(", ")}, beyond the core's chunks`);
}
const beyondBetterAuth = outside("better-auth.mjs").filter(
  (name) => !name.startsWith("better-auth/"),
);
if (beyondBetterAuth.length > 0) {
  fail(`dist/better-auth.mjs reaches ${beyondBetterAuth.join(", ")}, beyond Better Auth`);
}
const manifest = JSON.parse(
  readFileSync(new URL("../packages/arbor/package.json", import.meta.url), "utf8"),
);
for (const driver of ["pg", "better-sqlite3", "mysql2"]) {
  if (
    manifest.peerDependenciesMeta?.[driver]?.optional !== true ||
    driver in (manifest.dependencies ?? {})
  )
    fail(`${driver} isn't an optional peer dependency`);
}
console.log(
  "The adapters bundle no driver: pg, mysql2 and better-sqlite3 are optional peers, and only the PostgreSQL and MySQL entries import theirs",
);
console.log("The Better Auth entry loads only Better Auth and the core's chunks");

// An agent reads llms-full.txt as one file, away from the site, so a link to another page can't be
// relative to its page (#133). Blume writes those links from the site's root (`/models`), and each
// page opens with its `Source:` URL, which gives the host to resolve them against.
const guide = readFileSync(new URL("../packages/arbor/llms-full.txt", import.meta.url), "utf8");
const relative = guide.match(/\]\(\.{1,2}\/[^)]*\)/g);
if (relative) fail(`llms-full.txt has ${relative.length} relative links, such as ${relative[0]}`);
const pages = readdirSync(new URL("../site/docs", import.meta.url), { recursive: true }).filter(
  (name) => /\.mdx?$/.test(name) && !name.startsWith("_"),
).length;
const sources = guide.match(/^Source: https:\/\/arbor\.forestfuture\.dev\//gm)?.length ?? 0;
if (sources !== pages)
  fail(`llms-full.txt names the source URL of ${sources} pages, of the guide's ${pages}`);
console.log(
  `llms-full.txt names each of its ${pages} pages' source URL, and links no page relatively`,
);
