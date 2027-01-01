import { defineConfig } from "vite-plus";
import { DurationSequencer } from "./tests/support/duration-sequencer.ts";
import { leftOutNotice, whenSet, type ServerProjects } from "./tests/support/left-out-projects.ts";

// These tests run the `arbor` command, which loads the library through jiti from src/,
// compiling it in each test file's first test that loads it: about 0.6 s locally, 2–5 s on CI
// with coverage, past Vitest's 5 s default now and then (#416). An app loads it built.
const commandTestTimeout = 15_000;

// Better Auth's adapter test suite (#747) drops and recreates its tables before many of its tests,
// and its auth-flow tests hash passwords, each slower than Vitest's 5 s default on a loaded machine.
const betterAuthTestTimeout = 30_000;
const betterAuthHookTimeout = 60_000;

// A test file's setup that starts a workerd, or creates a database and the fixture's tables on a
// server, takes a second or two, but a loaded machine has pushed it past Vitest's 10 s hook
// default: several workerds at once (#538), or a stalled runner (#806). Other projects keep the
// default, so a setup that grows slow there still fails.
const slowSetupHookTimeout = 30_000;

// The same suite on Postgres (#269), and the Postgres adapter's own tests: the server DATABASE_URL
// names, as CI provides. Without it, they're left out, and the run says so (#695).
const postgres: ServerProjects = {
  variable: "DATABASE_URL",
  server: "a Postgres server's connection string",
  projects: [
    {
      extends: true,
      test: {
        name: "conformance:pg",
        include: ["tests/conformance/**/*.test.ts"],
        setupFiles: ["tests/support/conformance-setup.ts"],
        provide: { adapter: "pg" },
        hookTimeout: slowSetupHookTimeout,
      },
    },
    // Better Auth's adapter test suite through /better-auth on Postgres (#747).
    {
      extends: true,
      test: {
        name: "better-auth:pg",
        include: ["tests/better-auth/**/*.test.ts"],
        provide: { adapter: "pg" },
        testTimeout: betterAuthTestTimeout,
        hookTimeout: betterAuthHookTimeout,
      },
    },
    {
      // The Postgres adapter's own tests: its clients, on Node and in workerd.
      extends: true,
      test: {
        name: "integration:pg",
        include: ["tests/integration/pg/**/*.test.ts"],
        testTimeout: commandTestTimeout,
        hookTimeout: slowSetupHookTimeout,
      },
    },
  ],
};

// The same suite on MySQL (#697): the server MYSQL_URL names, as CI provides. Without it, it's
// left out, and the run says so.
const mysql: ServerProjects = {
  variable: "MYSQL_URL",
  server: "a MySQL server's connection string",
  projects: [
    {
      extends: true,
      test: {
        name: "conformance:mysql",
        include: ["tests/conformance/**/*.test.ts"],
        setupFiles: ["tests/support/conformance-setup.ts"],
        provide: { adapter: "mysql" },
        hookTimeout: slowSetupHookTimeout,
      },
    },
    {
      extends: true,
      test: {
        name: "better-auth:mysql",
        include: ["tests/better-auth/**/*.test.ts"],
        provide: { adapter: "mysql" },
        testTimeout: betterAuthTestTimeout,
        hookTimeout: betterAuthHookTimeout,
      },
    },
  ],
};

// The same suite on MariaDB, through the same /mysql entry (#698): the server MARIADB_URL names.
const mariadb: ServerProjects = {
  variable: "MARIADB_URL",
  server: "a MariaDB server's connection string",
  projects: [
    {
      extends: true,
      test: {
        name: "conformance:mariadb",
        include: ["tests/conformance/**/*.test.ts"],
        setupFiles: ["tests/support/conformance-setup.ts"],
        provide: { adapter: "mariadb" },
        hookTimeout: slowSetupHookTimeout,
      },
    },
    {
      extends: true,
      test: {
        name: "better-auth:mariadb",
        include: ["tests/better-auth/**/*.test.ts"],
        provide: { adapter: "mariadb" },
        testTimeout: betterAuthTestTimeout,
        hookTimeout: betterAuthHookTimeout,
      },
    },
  ],
};

// The MySQL adapter's own tests (its connections, errors and transactions), on the server
// MYSQL_URL names, or MARIADB_URL's when only it is set, as in CI's MariaDB jobs.
const mysqlAdapter: ServerProjects = {
  variable: ["MYSQL_URL", "MARIADB_URL"],
  server: "a MySQL or MariaDB server's connection string",
  projects: [
    {
      extends: true,
      test: {
        name: "integration:mysql",
        include: ["tests/integration/mysql/**/*.test.ts"],
        testTimeout: commandTestTimeout,
        hookTimeout: slowSetupHookTimeout,
      },
    },
  ],
};

export default defineConfig({
  // Each database project left out for want of a server prints a line when the tests start.
  plugins: [leftOutNotice([postgres, mysql, mariadb, mysqlAdapter])],
  staged: {
    "*": "vp check --fix",
  },
  resolve: {
    // Resolves the package's own name to src/, from tsconfig.json's `paths` (one mapping for
    // TypeScript and tests), so the documentation's examples import it as an app would.
    tsconfigPaths: true,
  },
  test: {
    // CI's shards (--shard) split the test files by how long each took in a recorded run, so they
    // take about as long as each other. `vp run test:durations <run-id>` refreshes the record (#614).
    sequence: { sequencer: DurationSequencer },
    // A local run takes a quarter of the cores, so the machine stays usable while it runs; a full
    // run had kept every core busy for over two minutes (#771). CI's runners keep the default.
    maxWorkers: process.env["CI"] ? undefined : "25%",
    // `vp run coverage` fails when branch coverage of the library and command line drops below the
    // floor (#121). CI runs the tests in shards and checks the floor on their merged coverage
    // (#365). The Best Practices `dynamic_analysis` criterion asks for 80%.
    coverage: {
      provider: "v8",
      include: ["packages/*/src/**/*.ts", "packages/*/cli/**/*.ts"],
      reporter: ["text-summary"],
      thresholds: { branches: 90 },
    },
    projects: [
      {
        extends: true,
        test: { name: "unit", include: ["tests/unit/**/*.test.ts"] },
      },
      {
        // The D1 adapter's own tests: real D1 via Miniflare, running in Node (see ADR-0002).
        extends: true,
        test: {
          name: "integration:d1",
          include: ["tests/integration/d1/**/*.test.ts"],
          testTimeout: commandTestTimeout,
        },
      },
      {
        // The portable conformance suite, once per adapter, each through its harness (#267).
        extends: true,
        test: {
          name: "conformance:d1",
          include: ["tests/conformance/**/*.test.ts"],
          setupFiles: ["tests/support/conformance-setup.ts"],
          provide: { adapter: "d1" },
          // Each file starts its own workerd, so a loaded machine (a CI shard running several with
          // coverage, or several local runs at once) slows every D1 statement and can push a test
          // past Vitest's 5 s default (#538).
          testTimeout: 15_000,
          hookTimeout: slowSetupHookTimeout,
        },
      },
      {
        // The same suite on SQLite files through the /sqlite entry, on node:sqlite (#692).
        extends: true,
        test: {
          name: "conformance:sqlite",
          include: ["tests/conformance/**/*.test.ts"],
          setupFiles: ["tests/support/conformance-setup.ts"],
          provide: { adapter: "sqlite" },
        },
      },
      {
        // The same suite through the /sqlite entry on its other driver, better-sqlite3 (#693).
        extends: true,
        test: {
          name: "conformance:better-sqlite3",
          include: ["tests/conformance/**/*.test.ts"],
          setupFiles: ["tests/support/conformance-setup.ts"],
          provide: { adapter: "better-sqlite3" },
        },
      },
      // Better Auth's adapter test suite through /better-auth (#747), once per local database, each
      // picking its adapter as the conformance suite does.
      {
        extends: true,
        test: {
          name: "better-auth:d1",
          include: ["tests/better-auth/**/*.test.ts"],
          provide: { adapter: "d1" },
          testTimeout: betterAuthTestTimeout,
          hookTimeout: betterAuthHookTimeout,
        },
      },
      {
        extends: true,
        test: {
          name: "better-auth:sqlite",
          include: ["tests/better-auth/**/*.test.ts"],
          provide: { adapter: "sqlite" },
          testTimeout: betterAuthTestTimeout,
          hookTimeout: betterAuthHookTimeout,
        },
      },
      {
        extends: true,
        test: {
          name: "better-auth:better-sqlite3",
          include: ["tests/better-auth/**/*.test.ts"],
          provide: { adapter: "better-sqlite3" },
          testTimeout: betterAuthTestTimeout,
          hookTimeout: betterAuthHookTimeout,
        },
      },
      {
        // The /sqlite entry's own tests: what only it does, on SQLite files.
        extends: true,
        test: { name: "integration:sqlite", include: ["tests/integration/sqlite/**/*.test.ts"] },
      },
      // The same suite on Postgres, and its own tests: only with a server to run on.
      ...whenSet(postgres),
      // The same suite on MySQL and on MariaDB, and the adapter's own tests: only with a server to
      // run on.
      ...whenSet(mysql),
      ...whenSet(mariadb),
      ...whenSet(mysqlAdapter),
      // The built package, packed and bundled by Wrangler, in workerd (#10): only for
      // `vp run test:workerd`, which sets ARBOR_WORKERD, since it needs `vp run build` first.
      ...(process.env["ARBOR_WORKERD"] === "1"
        ? [
            {
              extends: true,
              test: { name: "workerd", include: ["tests/workerd/**/*.test.ts"] },
            },
          ]
        : []),
      // The built package, packed, under the Bun tools/bun pins (#695): only for `vp run test:bun`,
      // which sets ARBOR_BUN, since it needs `vp run build` first. Vitest runs in Node; Bun runs
      // the app.
      ...(process.env["ARBOR_BUN"] === "1"
        ? [
            {
              extends: true,
              test: { name: "bun", include: ["tests/bun/**/*.test.ts"] },
            },
          ]
        : []),
      // The harness that compares Arbor with other ORMs (tools/benchmarks, #941), on the Postgres
      // server BENCHMARK_DATABASE_URL names: only for `vp run test:benchmarks`, which sets
      // ARBOR_BENCHMARKS, since it needs `vp run build` and `vp run bench:install` first. It checks
      // what each ORM returns, writes and sends, never how fast. Its files run one at a time, so no
      // two seed the server at once.
      ...(process.env["ARBOR_BENCHMARKS"] === "1"
        ? [
            {
              extends: true,
              test: {
                name: "benchmarks",
                include: ["tests/benchmarks/**/*.test.ts"],
                fileParallelism: false,
                testTimeout: 30_000,
                hookTimeout: 120_000,
              },
            },
          ]
        : []),
      // Real remote D1 through Wrangler's remote bindings (docs/agents/remote-smoke.md): only for
      // `vp run test:remote`, which sets D1_REMOTE_SMOKE, so a plain `vp test` stays local even
      // with the credentials in the environment (#202). Still skipped without them.
      ...(process.env["D1_REMOTE_SMOKE"] === "1"
        ? [
            {
              extends: true,
              test: {
                name: "remote",
                include: ["tests/remote/**/*.test.ts"],
                testTimeout: 60_000,
                hookTimeout: 120_000,
              },
            },
          ]
        : []),
    ],
  },
  lint: {
    // Each contender of the ORM benchmarks (#941) needs its own install, which this check doesn't
    // have, and these rules read types: `vp run bench:types` type-checks them after `vp run bench:install`.
    ignorePatterns: ["tools/benchmarks/contenders/**"],
    options: {
      typeAware: true,
      typeCheck: true,
    },
    rules: {
      // Size and complexity limits: small, understandable internals (brief, principle 5).
      complexity: ["error", { max: 10 }],
      "max-depth": ["error", { max: 3 }],
      "max-params": ["error", { max: 4 }],
      "max-lines-per-function": ["error", { max: 60, skipBlankLines: true, skipComments: true }],
      // Turning off one of the repo's own rules says why, after `--` (scripts/lint/).
      "arbor/disable-reason": "error",
      // A predicate starts with 'is' or 'has', where its return type is written (#380) or its body
      // answers yes or no (#525).
      "arbor/predicate-name": "error",
      // A doc comment sits directly above what it documents, not above another doc comment (#534).
      "arbor/no-orphan-doc-comment": "error",
      // fc.assert returns a promise, so a property test that doesn't await it passes unchecked.
      "typescript/no-floating-promises": "error",
      // `void` makes a statement of an expression the type tests only name, under @ts-expect-error,
      // and drops what an awaited call returns.
      "typescript/no-meaningless-void-operator": "off",
    },
    jsPlugins: ["./scripts/lint/plugin.mjs", "eslint-plugin-regexp"],
    overrides: [
      {
        // Each library and command line module opens with what it owns (scripts/lint/), and stays
        // small enough to read: a module that outgrows the limit is split, not exempted. Its
        // regexes take linear time, since an app's or a database's text reaches them (#404).
        files: ["packages/*/src/**/*.ts", "packages/*/cli/**/*.ts"],
        rules: {
          "arbor/module-header": "error",
          // The library's own lookups by a record's key keep it as stored (#354).
          "arbor/stored-key-lookup": "error",
          // An object of computed keys is built whole, with Object.fromEntries, or kept in a Map,
          // where a `__proto__` key stays a key (#122, #433, #473).
          "arbor/no-computed-key-into-object": "error",
          "regexp/no-super-linear-move": "error",
          "regexp/no-super-linear-backtracking": "error",
          "max-lines": ["error", { max: 500, skipBlankLines: true, skipComments: true }],
        },
      },
      {
        // The project reader sits below the schema reader: schema/ imports project/, never back.
        files: ["packages/arbor/cli/project/**"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: ["../schema", "../schema/**", "**/cli/schema/**"],
                  message:
                    "cli/project/ sits below cli/schema/: move what both need into cli/project/.",
                },
              ],
            },
          ],
        },
      },
      {
        // The core knows a database only through an Adapter, so it never imports one (ADR-0016):
        // the command loads its adapters' plugins by name, with import() (cli/project/adapters.ts).
        // Nor does it import an integration, such as /better-auth, which builds on it (#747).
        files: ["packages/arbor/**/*.ts"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: [
                    "**/adapters/**",
                    "@forestfuture/arbor/d1",
                    "@forestfuture/arbor/mysql",
                    "@forestfuture/arbor/postgresql",
                    "@forestfuture/arbor/sqlite",
                  ],
                  message: "The core reaches a database through its Adapter: see src/adapter.ts.",
                },
                {
                  group: ["**/integrations/**", "@forestfuture/arbor/better-auth"],
                  message: "An integration builds on the core, and the core never imports one.",
                },
              ],
            },
          ],
        },
      },
      {
        // The registry of adapters, the one module that loads their plugins, with import().
        files: ["packages/arbor/cli/project/adapters.ts"],
        rules: { "no-restricted-imports": "off" },
      },
      {
        // An adapter reaches the core only as an app's install would, through its entries, and
        // never another adapter: its imports stay in its own folder (#301).
        files: ["packages/arbor/src/adapters/**/*.ts", "packages/arbor/cli/adapters/**/*.ts"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: ["../*", "../**", "**/arbor/src/**", "**/arbor/cli/**"],
                  message:
                    "Import the core from @forestfuture/arbor, or its /adapter or /cli entry.",
                },
                {
                  group: [
                    "@forestfuture/arbor/d1",
                    "@forestfuture/arbor/mysql",
                    "@forestfuture/arbor/postgresql",
                    "@forestfuture/arbor/sqlite",
                  ],
                  message: "An adapter never imports another adapter.",
                },
              ],
            },
          ],
        },
      },
      {
        // An integration, such as /better-auth (#747), follows an adapter's rules: it reaches the
        // core only through its entries, and never imports an adapter or another integration. It
        // never imports the command either: Better Auth's `createSchema` loads /cli with import()
        // when `npx auth generate` calls it, from a name a bundler doesn't follow (#749).
        files: ["packages/arbor/src/integrations/**/*.ts"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: ["../*", "../**", "**/arbor/src/**", "**/arbor/cli/**"],
                  message: "Import the core from @forestfuture/arbor, or its /adapter entry.",
                },
                {
                  group: [
                    "@forestfuture/arbor/better-auth",
                    "@forestfuture/arbor/cli",
                    "@forestfuture/arbor/d1",
                    "@forestfuture/arbor/mysql",
                    "@forestfuture/arbor/postgresql",
                    "@forestfuture/arbor/sqlite",
                  ],
                  message:
                    "An integration never imports an adapter, another integration or the command.",
                },
              ],
            },
          ],
        },
      },
      {
        // Comments and test names say what the code does, not where the idea came from
        // (CODING_STANDARDS.md, Names and comments; #515).
        files: ["packages/*/src/**", "packages/*/cli/**", "tests/**"],
        // The words are the names of where an idea came from.
        rules: { "arbor/say-what-it-does": ["error", { words: ["Rails"] }] },
      },
      {
        // A file `arbor schema` writes is left as written: its comments carry table and
        // migration names, and it's regenerated, not edited.
        files: [
          "tests/fixtures/DB.ts",
          "tests/fixtures/LOGS.ts",
          "tests/fixtures/schema-project/schema.ts",
        ],
        rules: { "arbor/say-what-it-does": "off" },
      },
      {
        // A describe() callback holds a whole suite, so it's long by design. The rules below are
        // CODING_STANDARDS.md's Tests: a test waits on an event, a gate, or a polled state, never
        // a fixed delay. It asserts results, not SQL text. It acts on one Model, and deletes rows
        // only before it asserts. Its name stands alone.
        files: ["tests/**"],
        rules: {
          "max-lines-per-function": "off",
          "arbor/no-delete-between-assertions": "error",
          "arbor/no-fixed-delay": "error",
          "arbor/no-sql-text": "error",
          "arbor/one-model-per-test": "error",
          "arbor/standalone-test-name": "error",
        },
      },
      {
        // Running a command compiles the library through jiti, too slow for the unit project's
        // 5 s default, so a test that runs one goes where commandTestTimeout applies (#485). The
        // command line's main() stays open to unit tests, for its usage and unknown-flag answers.
        // runInit stays open too, since init compiles nothing (#314). Oxlint's regex has no
        // look-ahead, so run[^I] opens every runI* name: give a new command another name.
        files: ["tests/unit/**"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: ["**/cli/*/command.ts"],
                  importNamePattern: "^(run[^I]|watch)",
                  message:
                    "Running a command compiles the library: put the test in integration:d1 or integration:pg.",
                },
                {
                  group: ["**/cli/project/load.ts"],
                  importNames: ["loadLibrary"],
                  message:
                    "Running a command compiles the library: put the test in integration:d1 or integration:pg.",
                },
                {
                  group: ["**/cli/schema/models.ts"],
                  importNames: ["withModels"],
                  message:
                    "Running a command compiles the library: put the test in integration:d1 or integration:pg.",
                },
                {
                  group: ["**/cli/console/project.ts"],
                  importNames: ["loadProject"],
                  message:
                    "Running a command compiles the library: put the test in integration:d1 or integration:pg.",
                },
              ],
            },
          ],
        },
      },
      {
        // toSql's SQL text is the result its own tests check.
        files: ["tests/conformance/to-sql.test.ts"],
        rules: { "arbor/no-sql-text": "off" },
      },
    ],
  },
  fmt: {
    // Kept verbatim: the original design brief, skills vendored from upstream, and the guide's
    // page projects' schemas, as arbor schema writes them.
    ignorePatterns: [
      "docs/brief.md",
      ".claude/skills/**",
      "skills-lock.json",
      "site/snippets/pages/*/src/db/schema.ts",
    ],
  },
});
