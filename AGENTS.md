# AGENTS.md

When reporting to me in chat, be extremely concise and sacrifice grammar for the sake of concision. A subagent's report to its parent agent stays complete, and files, commits, pull requests and GitHub comments keep full sentences.

## Agent skills

### Issue tracker

Issues live in GitHub Issues on `forestfuture/arbor`. Read one with `gh issue view <n> --repo forestfuture/arbor --json title,body,comments,labels,state`, since plain `gh issue view` prints nothing here. For any other `gh issue` command, read `docs/agents/issue-tracker.md` first.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Working on an issue

Follow `docs/agents/workflow.md` for every issue. In short: orient (the issue and its comments, `GLOSSARY.md`, the contract, ADRs) → **agree the test seams and open decisions with the human before writing tests**, unless a comment on the issue headed `Step-2 decisions (agreed)` already holds them (then build from it, in a worktree of your own; see the workflow's "Working in parallel") → build red → green, one committed slice at a time → `code-review` skill, acting on the findings that survive verification → push and open the pull request yourself → **merge only with the human's approval**, then close the issue with a summary. Workflow skills (`tdd`, `code-review`, `grilling`, `domain-modeling`, `implement`, `implement-spec`, `to-spec`, `pr`, `retro`, `codebase-design`) are in `.claude/skills/`. Agents other than Claude Code can read each `SKILL.md` as plain instructions. To update or add skills, see `.claude/skills/README.md`.

## Project

- Naming and attribution: ForestFuture, never a person, in every file; see `CONTRIBUTING.md#naming-and-attribution`.
- Read `GLOSSARY.md` (glossary), `docs/contract.md` (agreed behavior) and `docs/adr/` before changing the public API.
- Package: `packages/arbor` is `@forestfuture/arbor`: the core in `src/`, the `arbor` command in `cli/`, and each adapter as an entry, its runtime in `src/adapters/<name>/` and its plugin for the command in `cli/adapters/<name>/` (`/d1`, `/postgresql`, `/sqlite`, `/mysql`; ADR-0019). An integration is an entry too, its runtime in `src/integrations/<name>/` (`/better-auth`, #747), and follows an adapter's import rules. An adapter imports the core only through its entries (`@forestfuture/arbor`, `/adapter`, `/cli`) and never another adapter, and the core never imports an adapter, but the command's registry (`cli/project/adapters.ts`) loads each plugin; lint enforces it (ADR-0016). `pg` and `mysql2` are optional peer dependencies. `vp run build` builds the package.
- Module map: every file in `packages/*/src/` and `packages/*/cli/` opens with a line saying what it owns. List them with `grep -m1 -H '^//' packages/*/src/*.ts packages/*/src/*/*.ts packages/*/src/*/*/*.ts packages/*/cli/*.ts packages/*/cli/*/*.ts packages/*/cli/adapters/*/*.ts` before searching the code (lint enforces the line).
- Dependency APIs (D1 types, Wrangler, Miniflare, Vite+, Oxlint, Blume, tsdown): `docs/agents/dependencies.md` says where each lives.
- Library code in `packages/*/src/` must run on Cloudflare Workers. It's type-checked against `@cloudflare/workers-types` only (`src/tsconfig.json`), with no Node APIs. The exceptions are `AsyncLocalStorage`, for `withDatabase`, `noTouching` and `withLocale`, and `node:crypto`, for encrypted attributes (ADR-0029), each loaded through `src/builtin-module.ts` when it's first needed, and guarded, so Workers without Node.js compatibility still build and run (ADR-0012). `cloudflare:workers` is loaded only when it's needed too: for a Model's binding, the signing secret or the encryption key. The `/sqlite` adapter (`src/adapters/sqlite/`) runs only on Node.js and Bun: it loads `node:sqlite`, `node:path`, `node:fs` and `node:url` with `process.getBuiltinModule` when it first opens a file, and better-sqlite3 through `node:module`'s `createRequire` only when a driver names it, typing the parts it calls itself.
- Tests: `tests/unit/**` (no database; `tests/unit/schema-lint.test.ts` lints with the ESLint `tools/eslint` pins, after `pnpm install --dir tools/eslint`, and is skipped without them outside CI), `tests/conformance/**` (the portable conformance suite, run per adapter through `tests/support/harness.ts`; `conformance:d1` runs it on Miniflare D1), `tests/integration/d1/**` (`integration:d1`, the D1 adapter's own tests and its command's, real D1 through Miniflare in Node; see ADR-0002 and `tests/support/d1.ts`), `tests/integration/pg/**` (`integration:pg`, the PostgreSQL adapter's own tests), `tests/integration/mysql/**` (`integration:mysql`, the MySQL adapter's own tests; `conformance:mysql` runs the suite against the server `MYSQL_URL` names, and both are left out without it), `tests/integration/sqlite/**` (`integration:sqlite`, the SQLite adapter's own tests; `conformance:sqlite` and `conformance:better-sqlite3` run the suite on temporary files with each driver), `tests/workerd/**` (`vp run test:workerd`, after `vp run build`: the packed package, bundled by Wrangler, in workerd, `/mysql` through local Hyperdrive when `MYSQL_URL` is set; plain `vp test` leaves it out), `tests/better-auth/**` (`better-auth:d1`, `:sqlite`, `:better-sqlite3`, `:pg`, `:mysql` and `:mariadb`: Better Auth's own adapter suites and the `/better-auth` entry's tests, each on its database as the conformance projects are), `tests/bun/**` (`vp run test:bun`, after `vp run build` and `pnpm install --dir tools/bun`: the packed package under the Bun `tools/bun` pins, `/mysql` too when `MYSQL_URL` is set), `tests/benchmarks/**` (`vp run test:benchmarks`, after `vp run bench:install`: that each ORM `tools/benchmarks` compares does the same work, never how fast, and that `vp run bench` and `vp run bench:hetzner` remove the servers they start; its README covers the comparison), and `tests/remote/**` (smoke suites against a real remote D1 and a real Hyperdrive, skipped unless configured; see `docs/agents/remote-smoke.md`). `conformance:pg` and `integration:pg` run against the Postgres server `DATABASE_URL` names, and are left out without it, with a line saying so; CI requires them. CI also runs the SQLite projects on Node 24.16.0 and 26. `docs/agents/test-databases.md` says how to run each database project. Run one project with `vp test --project unit`.
- Behavior is the contract: every public behavior needs a test against a real database. Portable behavior goes in `tests/conformance/`, which can't name D1; what only D1 does goes in `tests/integration/d1/`.
- A public change updates every file in `CONTRIBUTING.md#what-a-public-change-touches`, a changeset included (`docs/agents/releasing.md`). Merging CI's Version Packages pull request is what publishes to npm.
- `vp check` enforces size and complexity limits (Oxlint `complexity`, `max-depth`, `max-params`, `max-lines-per-function`, and `max-lines` per module in `vite.config.ts`: 10 complexity, 3 deep, 4 params, 60 lines per function, 500 per module). Plan small functions; split code that hits a limit rather than raising it. `vp run knip` reports unused files, exports and dependencies.

<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Built-in Commands vs Scripts

`vp <name>` runs a built-in command. `vp run <name>` runs a `package.json` script or a `vite.config.ts` task. Scripts cannot overwrite built-ins, so `vp dev` and `vp run dev` may do different things. Check `package.json` and `vite.config.ts` first, and run `vp run <name>` when the project defines a script or task with that name.

## Imports

Import `defineConfig` from `vite-plus` in `vite.config.ts`. Import test APIs (`describe`, `it`/`test`, `expect`, `vi`, hooks) from `vite-plus/test`, not from `vitest` or `@jest/globals`. A single `vite-plus` install provides them; `vp test` resolves its bundled Vitest 5 even if `vitest` is not in `package.json`, so run `tsc` and `vp lint` to catch leftover `vitest` imports that npm hoisting masks.

- Keep test configuration in the `test` block of `vite.config.ts` and remove `vitest.config.*` — Vitest loads `vitest.config.*` before `vite.config.ts` and ignores `test` settings in `vite.config.ts` while it exists.
- Custom matchers (`expect.extend`): declare methods directly on `interface Matchers<R extends void | Promise<void> = void | Promise<void>, T = unknown>` inside `declare module 'vite-plus/test'` with `import 'vite-plus/test'`. Keeping `declare module 'vitest'` requires a direct `vitest` dependency pinned to Vite+'s exact bundled version. Return `R` for synchronous matchers and `Promise<void>` for asynchronous matchers. Avoid legacy `Assertion<T>` declarations that return the received type, `unknown` or `any`. Keep generic defaults identical or `tsc` reports `TS2428`.
- Register jest-dom matchers with `import '@testing-library/jest-dom/vitest'` in a file listed in `test.setupFiles` or in each test file that uses them. The root entry targets Jest. For type checking, include the TypeScript setup file in `tsconfig.json` or add `@testing-library/jest-dom/vitest` to `compilerOptions.types`. The `types` entry loads declarations only. With jest-dom `<8` or `TS2428`/`TS2320` in `node_modules` `.d.ts` files, set `skipLibCheck: true` and verify matcher types in `.ts` files with `@ts-expect-error` probes. For global test types without a direct `vitest` dependency, use `"vite-plus/test/globals"` in `tsconfig.json` `types` instead of `"vitest/globals"`.
- Migrating from Jest? Follow `node_modules/vite-plus/docs/guide/migrate-jest.md`: `vp migrate` does not convert Jest tests or config. Move `jest.config.*` into `test` in `vite.config.ts` (merge `setupFiles` + `setupFilesAfterEnv` into `test.setupFiles`), convert `jest.*` to `vi` from `vite-plus/test`, rewrite `moduleNameMapper` aliases/extension regexes (anchor with `^.*` and absolute paths), remove `'jest'` from `tsconfig` `types`, and uninstall `jest`, `ts-jest`/`babel-jest`, `@types/jest`, and `jest-environment-*`.

## Running Scripts

Run TypeScript and JavaScript files with `vpx <file>`, for example `vpx ./scripts/seed.ts --dry-run`. It handles enums, decorators, JSX, and tsconfig `paths`, so do not add `tsx` or `ts-node` to run scripts. `vpx --watch <file>` reruns the file when a file it uses changes, in place of `tsx watch`. `vp node <file>` runs plain Node.js.

## Tool Versions

Run `vp toolchain` to show versions and relationships in the active Vite+
release. Add a tool name to select part of the graph. For example, run
`vp toolchain vite`. Use `--global` to ignore the local `vite-plus` package. Use
`vp why <package>` to show the package-manager dependency graph.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.
- [ ] Check if there are `vite.config.ts` tasks or `package.json` scripts necessary for validation, run via `vp run <script>`.
- [ ] If setup, runtime, or package-manager behavior looks wrong, run `vp env doctor` and include its output when asking for help.

<!--VITE PLUS END-->
