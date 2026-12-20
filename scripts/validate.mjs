// The checks CI runs, in CI's order, with one line per step: the failing step's output follows it.
// Run with `vp run validate` before asking to push (docs/agents/workflow.md, step 5). It first checks
// that the Postgres and MySQL servers the coverage floor needs answer, so a run without them stops
// at once rather than minutes later at the floor (docs/agents/test-databases.md).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const wrangler = fileURLToPath(
  new URL("../tools/docs-deploy/node_modules/.bin/wrangler", import.meta.url),
);

const steps = [
  { name: "check", args: ["check"] },
  // The linters tests/unit/schema-lint.test.ts runs, pinned by tools/eslint (#920).
  {
    name: "eslint install",
    command: "pnpm",
    args: ["install", "--frozen-lockfile", "--ignore-scripts"],
    cwd: "tools/eslint",
  },
  { name: "test and coverage", args: ["run", "coverage"] },
  { name: "build", args: ["run", "build"] },
  { name: "public types", args: ["run", "check:public-types"] },
  { name: "knip", args: ["run", "knip"] },
  { name: "docs build", args: ["run", "docs:build"] },
  { name: "package contents", args: ["run", "check:package"] },
  // The packed package, bundled by Wrangler, in workerd: after the build (#10).
  { name: "workerd", args: ["run", "test:workerd"] },
  // The packed package under the Bun tools/bun pins: after the build (#695).
  {
    name: "bun install",
    command: "pnpm",
    args: ["install", "--frozen-lockfile"],
    cwd: "tools/bun",
  },
  { name: "bun", args: ["run", "test:bun"] },
  // docs-deploy's own Wrangler, as check runs it (#253).
  {
    name: "docs deploy install",
    command: "pnpm",
    args: ["install", "--frozen-lockfile", "--ignore-scripts"],
    cwd: "tools/docs-deploy",
  },
  { name: "guide deploy dry run", command: wrangler, args: ["deploy", "--dry-run"], cwd: "site" },
  {
    name: "library list deploy dry run",
    command: wrangler,
    args: ["deploy", "--dry-run", "--config", "host/wrangler.jsonc"],
    cwd: "site",
  },
  {
    name: "d1-record redirect deploy dry run",
    command: wrangler,
    args: ["deploy", "--dry-run", "--config", "redirect/wrangler.jsonc"],
    cwd: "site",
  },
  {
    name: "active-record redirect deploy dry run",
    command: wrangler,
    args: ["deploy", "--dry-run", "--config", "redirect/active-record.wrangler.jsonc"],
    cwd: "site",
  },
];

/**
 * The servers whose projects branch coverage needs to reach its floor, each with a query for its
 * version. MariaDB's projects add little the MySQL ones don't, so they stay optional here.
 */
const servers = [
  {
    variable: "DATABASE_URL",
    name: "Postgres",
    async version(url) {
      const { default: pg } = await import("pg");
      const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 3000 });
      await client.connect();
      try {
        return (await client.query("SHOW server_version")).rows[0].server_version;
      } finally {
        await client.end();
      }
    },
  },
  {
    variable: "MYSQL_URL",
    name: "MySQL",
    async version(url) {
      const { createConnection } = await import("mysql2/promise");
      const connection = await createConnection({ uri: url, connectTimeout: 3000 });
      try {
        return (await connection.query("SELECT VERSION() AS version"))[0][0].version;
      } finally {
        await connection.end();
      }
    },
  },
];

/** The newest MySQL CI runs, as "9.7", from the images compose.yml pins. */
function newestCiMysql() {
  const compose = readFileSync(new URL("../compose.yml", import.meta.url), "utf8");
  const versions = [...compose.matchAll(/image: mysql:(\d+)\.(\d+)/g)].map(([, major, minor]) => [
    Number(major),
    Number(minor),
  ]);
  versions.sort(([a, b], [c, d]) => c - a || d - b);
  return versions.length > 0 ? versions[0].join(".") : undefined;
}

/** A warning when the local MySQL is older than CI's newest, which can refuse what it accepts. */
function mysqlVersionNote(version) {
  const newest = newestCiMysql();
  const local = version.split(".").slice(0, 2).join(".");
  if (newest === undefined || local === newest) return undefined;
  return `note  MySQL here is ${local}, CI's test shards run ${newest}: a function or syntax ${newest} dropped passes here and fails there.`;
}

/** Why a server the floor needs isn't there, or undefined once it answers. */
async function serverProblem({ variable, name, version }) {
  const url = process.env[variable];
  if (!url) return `${variable} is unset: set it to a local ${name} server's connection string.`;
  try {
    const found = await version(url);
    console.log(`pass  ${name} ${found} at ${variable}`);
    if (name === "MySQL") {
      const note = mysqlVersionNote(found);
      if (note) console.log(note);
    }
    return undefined;
  } catch (error) {
    return `${variable}'s ${name} server doesn't answer: ${error.message}`;
  }
}

const problems = (await Promise.all(servers.map(serverProblem))).filter(Boolean);
if (problems.length > 0) {
  console.log("FAIL  database servers: without them coverage falls below its floor.");
  console.log(problems.join("\n"));
  console.log("docs/agents/test-databases.md says how to start each one.");
  process.exit(1);
}

/**
 * Node's warning for a timer longer than 2³¹ ms, printed on every test file: dropped from a failing
 * step's output, where it fills the tail and pushes out the failure's cause.
 */
const noise =
  /TimeoutOverflowWarning|^Timeout duration was set to 1\.$|^\(Use `node --trace-warnings/;

for (const { name, command = "vp", args, cwd } of steps) {
  const started = Date.now();
  const run = spawnSync(command, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (run.status === 0) {
    console.log(`pass  ${name} (${seconds}s)`);
    continue;
  }
  console.log(`FAIL  ${name} (${seconds}s), \`${[command, ...args].join(" ")}\`:`);
  const output = `${run.stdout}${run.stderr}`
    .trimEnd()
    .split("\n")
    .filter((line) => !noise.test(line));
  console.log(output.slice(-80).join("\n"));
  process.exit(run.status ?? 1);
}
console.log("All steps passed.");
