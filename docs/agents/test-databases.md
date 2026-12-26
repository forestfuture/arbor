# Running the database tests

Every public behavior is tested against a real database. This page says which test projects reach which database, what each needs on your machine, and how CI runs the ones a plain `vp test` can't.

| Project                                                                                                                      | Database                                                                                   | Runs in `vp test`                                                            |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| `conformance:d1`, `integration:d1`, `better-auth:d1`                                                                         | D1, through Miniflare                                                                      | Always                                                                       |
| `conformance:sqlite`, `conformance:better-sqlite3`, `integration:sqlite`, `better-auth:sqlite`, `better-auth:better-sqlite3` | A temporary SQLite file                                                                    | Always                                                                       |
| `conformance:pg`, `integration:pg`, `better-auth:pg`                                                                         | The Postgres server `DATABASE_URL` names                                                   | Only with `DATABASE_URL` set                                                 |
| `conformance:mysql`, `better-auth:mysql`                                                                                     | The MySQL server `MYSQL_URL` names                                                         | Only with `MYSQL_URL` set                                                    |
| `conformance:mariadb`, `better-auth:mariadb`                                                                                 | The MariaDB server `MARIADB_URL` names                                                     | Only with `MARIADB_URL` set                                                  |
| `integration:mysql`                                                                                                          | `MYSQL_URL`'s server, or else `MARIADB_URL`'s                                              | Only with either set                                                         |
| `workerd`                                                                                                                    | D1, and `MYSQL_URL`'s server through local Hyperdrive, in workerd, on the packed package   | Only through `vp run test:workerd`; its MySQL file only with `MYSQL_URL` set |
| `bun`                                                                                                                        | A SQLite file, and `MYSQL_URL`'s server, under Bun, on the packed package                  | Only through `vp run test:bun`; its MySQL file only with `MYSQL_URL` set     |
| `benchmarks`                                                                                                                 | The Postgres server `BENCHMARK_DATABASE_URL` names, or else compose.yml's `postgres-bench` | Only through `vp run test:benchmarks`                                        |
| `remote`                                                                                                                     | A real remote D1 and Hyperdrive                                                            | Only through `vp run test:remote` ([remote-smoke.md](remote-smoke.md))       |

The `better-auth:*` projects run Better Auth's own adapter test suites against the `/better-auth` entry on each database (#747). `tests/better-auth/disabled-tests.ts` lists any of its tests that can't pass yet, each with its reason and issue.

## A project left out

A project that needs a server runs only when its variable names one. When it's left out, `vp test` prints a line naming the project and the variable before the tests start:

```text
conformance:pg left out: set DATABASE_URL to a Postgres server's connection string to run it.
```

A run filtered with `--project` to other projects prints nothing. A run filtered to a left-out project prints its line, then ends with Vitest's `No test files found`. CI's test shards set `DATABASE_URL` and `MYSQL_URL`, and its `mariadb` job `MARIADB_URL`, so every database project runs there. A local pass with these lines didn't touch that database, and `vp run coverage` falls short of the branch-coverage floor without Postgres and MySQL. So `vp run validate` first checks that the servers `DATABASE_URL` and `MYSQL_URL` name answer, and stops at once when either doesn't. It also notes when the local MySQL isn't the newest one CI runs. The server-gated projects are listed in `vite.config.ts`, and `tests/support/left-out-projects.ts` prints the lines.

## The servers in compose.yml

`compose.yml` holds every server CI tests against, each pinned by digest: `postgres` (17), `mysql` (9.7), `mysql-8.4`, `mariadb-10.11` and `mariadb-12.3`. Start one with Docker, and stop them all when you're done:

```sh
docker compose up --detach --wait postgres mysql
docker compose down
```

Each keeps its data in memory and skips the work that makes writes survive a crash: Postgres runs with `fsync`, `synchronous_commit` and `full_page_writes` off, and MySQL and MariaDB flush their logs once a second, with no doublewrite buffer and no binary log. A test database is thrown away, so nothing in it needs to survive. In memory, a stalled disk can't slow the tests, and a MySQL file's setup takes less than half as long. The projects on a server allow a file's setup 30 seconds, since a whole CI run can still go slow (#806).

The MySQL and MariaDB servers all listen on 3306, so run one at a time, or give MariaDB another port with `MARIADB_PORT`. A container stopped with `docker compose down` loses its data.

In CI, each job that tests a server starts it with `scripts/databases.sh start` before installing anything, so the server pulls and starts while setup-vp runs. A GitHub service container would start before the job's first step, with the job waiting on it. `scripts/databases.sh wait` then waits for it just before the tests that need it, and a job that fails prints the servers' logs.

## Postgres

Any Postgres 17 server works. Its database is emptied by the tests, so give them one of their own:

```sh
docker compose up --detach --wait postgres
DATABASE_URL=postgres://postgres:postgres@localhost:5432/active_record_test vp test
```

CI runs it in each test shard.

## MySQL

MySQL 8.4 or later works. Each test file creates a database of its own on the server, named `arbor_` and a random suffix, and drops it when it's done, so `MYSQL_URL` needs a user that can create and drop databases. Its own database is only where the tests connect first:

```sh
docker compose up --detach --wait mysql
MYSQL_URL=mysql://root@127.0.0.1:3306/arbor_test vp test
```

CI runs MySQL 9.7 in each test shard, and its `mysql` job runs the MySQL projects on MySQL 8.4, the oldest the `/mysql` adapter supports. Its `static` job runs MySQL 8.4 too, for the packed `/mysql` entry in workerd and under Bun: Hyperdrive lists MySQL only to 8.x.

`tests/workerd/mysql.test.ts` and `tests/bun/mysql.test.ts` run with `MYSQL_URL` set and are skipped without it. The workerd file reaches the server through Miniflare's local Hyperdrive, as `wrangler dev` runs a binding's `localConnectionString`. Local Hyperdrive needs a password, so the file creates two users with one on the server, and drops them when it's done. It reaches the server without TLS, so a full `caching_sha2_password` login needs the server's RSA public key, which mysql2 fetches only when told to: the Worker opts in with `allowPublicKeyRetrieval` on a Pool of its own. A second user, which logs in without the opt-in, shows mysql2's refusal (#887). `tests/integration/mysql/public-key.test.ts` creates two such users too, on MySQL or MariaDB. So for `test:workerd` and `integration:mysql`, the user `MYSQL_URL` or `MARIADB_URL` names needs `CREATE USER` and `GRANT OPTION`.

## MariaDB

MariaDB 10.11 or later works, through the same `/mysql` adapter, which asks the server's `VERSION()` when it first connects. As with MySQL, each test file creates and drops a database of its own:

```sh
MARIADB_PORT=3307 docker compose up --detach --wait mariadb-12.3
MARIADB_URL=mysql://root@127.0.0.1:3307/arbor_test vp test --project conformance:mariadb --project integration:mysql
```

`integration:mysql` runs on `MYSQL_URL`'s server when it's set, so leave `MYSQL_URL` unset to run it on MariaDB. If another server already listens on the port, pick another: a MySQL there answers the tests instead, and fails them in ways that look like MariaDB's. CI's `mariadb` job runs both projects on MariaDB 10.11 and 12.3, and `check` merges their results with the shards'.

## SQLite on other Node versions

The `/sqlite` entry needs Node 24.16 or later (26.1 on Node 26), or Bun. CI's `sqlite` job runs the three SQLite projects on that floor, Node 24.16.0, and on the newest Node 26, beside the shards that run everything on `.node-version`. To run them on another Node locally, name it in `VP_NODE_VERSION`, which every `vp` command and the Node it starts follow:

```sh
vp env install 24.16.0
VP_NODE_VERSION=24.16.0 vp test --project conformance:sqlite --project conformance:better-sqlite3 --project integration:sqlite
```

The SQLite projects need nothing else: each test file makes its own temporary files.

## Bun

`vp run test:bun` runs an app on the packed package under Bun: its Models find a SQLite file through `DATABASE_URL` and `node:sqlite`, then create, find, write a batch, and hit a unique key. With `MYSQL_URL` set, a second app does the same on that server through `/mysql` and mysql2. Vitest runs in Node and Bun runs the app, so the whole suite never runs under Bun. It uses the one Bun `tools/bun` pins, exactly, with a lockfile of its own; Dependabot keeps it current. Install it once, and build the package first:

```sh
pnpm install --frozen-lockfile --dir tools/bun
vp run build
vp run test:bun
```

CI runs it in the `static` job, after the build, as it runs `vp run test:workerd`. `vp run validate` installs the pinned Bun and runs it too.

## Benchmarks

`vp run test:benchmarks` checks that each ORM in `tools/benchmarks` does the same work as raw `pg` (#941): its results, the rows it leaves and the queries it sends. It checks each one on a local D1 too, against the raw binding, with the round trips it makes (#976). It never checks speed. It has a Postgres of its own in `compose.yml`, on port 5433, whose writes are durable, since the comparison times them. [The benchmarks' README](../../tools/benchmarks/README.md) says how to install the ORMs and run the comparison. Agents ask before `vp run bench:d1:remote`, which deploys to a real Cloudflare account.

```sh
docker compose up --detach --wait postgres-bench
vp run bench:install
vp run test:benchmarks
```

CI runs it in the `Benchmarks` workflow, only when the benchmarks change. `vp run validate` leaves it out.

## ESLint

`tests/unit/schema-lint.test.ts` lints a generated schema with ESLint under typescript-eslint's `recommended` and `strict` configs (#920). typescript-eslint doesn't support the workspace's TypeScript, so ESLint, typescript-eslint and a TypeScript it supports are pinned in `tools/eslint`, with a lockfile of their own; Dependabot keeps them current. Without that install the test is skipped, with a line saying so, except on CI, where it fails. Install it once:

```sh
pnpm install --frozen-lockfile --ignore-scripts --dir tools/eslint
```

CI installs it in each test shard, and `vp run validate` installs it too.
