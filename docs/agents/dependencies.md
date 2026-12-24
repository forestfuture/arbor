# Where dependency APIs live

Read a dependency's types and docs from these paths, rather than searching `node_modules`:

- **D1 and the Workers runtime**: `node_modules/@cloudflare/workers-types/index.d.ts` (`D1Database`, `D1DatabaseSession`, and the `cloudflare:workers` module).
- **Wrangler's API** (`getPlatformProxy`, remote bindings): `node_modules/wrangler/wrangler-dist/cli.d.ts`. What it does that the types don't say, such as how D1 migrations are numbered and tracked, is in `cli.js` beside it.
- **Miniflare**: `node_modules/miniflare/dist/src/index.d.ts`. Tests and benchmarks start it only through `tests/support/miniflare.ts`. That helper writes Miniflare 5's config, which nests each Worker as `workers: [{ config }]`.
- **Vite+** commands and config: `node_modules/vite-plus/docs/guide/<command>.md`. `lint.md` covers the repo's own lint rules (`scripts/lint/`). `vp check` type-checks through tsrs, a Rust port of the TypeScript 7 compiler, so a type error that `tsc` doesn't report belongs at oxc-project/tsrs.
- **Oxlint rules** and their options: https://oxc.rs/docs/guide/usage/linter/rules.html. `vp lint --rules` prints nothing here.
- **Blume**, the documentation site: its docs are bundled at `site/node_modules/blume/docs/` (configuration in `configuration/index.mdx`, includes in `content/includes.mdx`, components in `content/components.mdx`), and its skills at `site/node_modules/blume/skills/`. `useblume.dev` has the same pages.
- **tsdown**, which `vp pack` runs in each package (`packages/*/vite.config.ts`): its config types are under `node_modules/.pnpm/@voidzero-dev+vite-plus-core@*/node_modules/@voidzero-dev/vite-plus-core/dist/tsdown/`.

## Waiting a week for new releases

`minimumReleaseAge` in `pnpm-workspace.yaml` (and in `tools/docs-deploy/pnpm-workspace.yaml` and `tools/benchmarks/pnpm-workspace.yaml`) holds every release back for a week, as Dependabot's `cooldown` does, so a compromised release is usually caught before it gets here. It applies to every install, not only Dependabot's: a hand bump or `pnpm update` takes the newest release that's at least a week old. A frozen install checks the lockfile too, and fails with `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` on any entry younger than a week that isn't excluded.

A release that can't wait, such as a security fix, goes in `minimumReleaseAgeExclude` as one exact version (`"name@1.2.3"`). Never exclude a bare name: that lets every later release through as well. Add a comment naming the advisory, and remove the entry once that version is a week old. The Vite+ entries stay, since each Vite+ bump replaces them.

## Peer ranges

Dependabot changes a range in a `package.json` only when the new release falls outside it (`versioning-strategy: increase-if-necessary`), so most of its bumps change only `pnpm-lock.yaml`. This keeps it from raising the peer ranges in `packages/arbor/package.json`. `pg` is a dev dependency and an optional peer, and raising a peer range is a public change that needs a changeset. Raise a peer range by hand, and only when the library needs the newer release.

When a Dependabot pull request does change `peerDependencies`, put the range back in a commit on its branch. Don't comment `@dependabot rebase` after that, because Dependabot rebuilds its branch from scratch and drops commits it didn't make. Update the branch from `main` instead.

## Bumping Vite+

Dependabot is told to leave `vite-plus`, `vitest` and `@vitest/coverage-v8` alone, because each needs the others to move with it. They all sit in the catalog in `pnpm-workspace.yaml`. Bump them together, in one change, by hand: `vp migrate` adds bare names to `minimumReleaseAgeExclude`, which [Waiting a week for new releases](#waiting-a-week-for-new-releases) forbids.

1. Read the release's dependencies with `vp pm view vite-plus@<version> dependencies`. It names the core and the Vitest it bundles.
2. In the catalog, set `vite-plus` to the new version and `vite` (`npm:@voidzero-dev/vite-plus-core@…`) to that core version. Since 1.8.0 the two differ: 1.8.0 needs core 8.3.8001. Set `vitest` and `@vitest/coverage-v8` to that Vitest version, exactly, since `vp test --coverage` refuses any other. Give each `minimumReleaseAgeExclude` entry the matching version. If that Vitest is under a week old, add exact entries for `vitest` and `@vitest/coverage-v8` too, and remove them once it's a week old.
3. Run `vp install`, then `vp toolchain` to check the versions. The install also rewrites the Vite+ section of `AGENTS.md` when the new release changes it. Commit that change on its own.
4. Run `vp run validate`.

## Bumping the docs deploy's Wrangler

CI's `docs-deploy` job runs its own Wrangler, pinned exactly in `tools/docs-deploy/package.json`, so the job holding the docs token never installs the workspace ([cloudflare-tokens.md](cloudflare-tokens.md)). Dependabot bumps it in a pull request of its own, separate from the workspace's `wrangler`. The folder sits outside `.github/` because Dependabot couldn't open pull requests for it there (#554). To bump it by hand, change the version there and run `pnpm install --ignore-scripts` in that folder. A release under a week old fails there too ([Waiting a week for new releases](#waiting-a-week-for-new-releases)). The `check` job dry-runs both docs deploys with it, so a pull request that breaks that Wrangler fails `check` before it reaches `main`.

That folder also names pnpm's version in its `devEngines`, so a pnpm bump changes it there, in `tools/eslint`, in `tools/bun` and in `tools/benchmarks`, as well as in the root `package.json`. Reinstall in each, since each lockfile records it too.

## Bumping the schema lint test's ESLint

`tests/unit/schema-lint.test.ts` lints a generated schema with the ESLint, typescript-eslint and TypeScript pinned exactly in `tools/eslint/package.json`, outside the workspace, because typescript-eslint supports only the TypeScript versions its peer range names, and the workspace's TypeScript is newer (#920). Dependabot bumps them in a pull request of their own, but leaves TypeScript's major alone: move it by hand once typescript-eslint's peer range takes the new one. To bump by hand, change the version there and run `pnpm install --ignore-scripts` in that folder. A release under a week old fails there too ([Waiting a week for new releases](#waiting-a-week-for-new-releases)). That folder names pnpm's version in its `devEngines` too.

## Bumping the benchmarks' ORMs

`tools/benchmarks` pins each ORM it compares exactly, in `contenders/<name>/package.json`, and again for D1 in `contenders/d1/<name>/package.json` (#976), outside the workspace and with one lockfile (#941). Dependabot bumps their minors and patches together. A new major is a contender of its own, or takes the old one's place, so add it by hand. `pg` is in that folder's catalog and overridden to one version, so every ORM runs on the same driver. To bump by hand, change the version and run `pnpm install --ignore-scripts` in `tools/benchmarks`, then `vp run bench:install`, `vp run bench:types` and `vp run test:benchmarks`.
