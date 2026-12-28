# Benchmarks

How fast Arbor is on Postgres beside other TypeScript ORMs, and beside raw `pg`, the driver they all run on.

| Contender  | What it is                                                                             |
| ---------- | -------------------------------------------------------------------------------------- |
| `pg`       | SQL written by hand on node-postgres: the baseline every other figure is compared with |
| `arbor`    | This repository's Arbor, installed from its packed tarball as an app gets it           |
| `drizzle`  | Drizzle ORM on its node-postgres driver                                                |
| `prisma-7` | Prisma ORM 7 on its `pg` driver adapter                                                |

Every version is pinned exactly, in each contender's `package.json` and in the lockfile.

## Correct an ORM's code

If you know one of these ORMs well, or maintain it, and its code here isn't how an app should write it, please open an issue or a pull request. Each ORM's code is one file, `contenders/<name>/contender.ts`, beside its schema, and `contenders/d1/<name>/contender.ts` for D1. A correction needs to:

- use the ORM's documented way to do the operation, with its default settings, and link the page that shows it
- return the same result as raw `pg`, or on D1 as the raw binding, and leave the same rows
- say in `queries` how many queries it sends, and on D1 in `roundTrips` how many times it goes there

`vp run test:benchmarks` checks the last two.

## What's measured

| Operation         | What it does                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------- |
| `find-by-key`     | Finds one author by primary key                                                                               |
| `filtered-page`   | Filters posts by two columns, newest first, and loads the second page of 10                                   |
| `load-1000`       | Loads 1,000 posts                                                                                             |
| `load-two-levels` | Loads 50 authors with their 500 posts and those posts' 2,500 comments                                         |
| `insert`          | Inserts one author and returns it                                                                             |
| `create`          | Arbor only: saves the same author through a Model with validations and callbacks, compared with `pg`'s insert |

`create` does more work than the insert it's compared with. The others have no equal of it, so it isn't a comparison between ORMs. Arbor's `insert` saves the same author with the same method, `create()`, through a Model without validations or callbacks, so the gap between Arbor's two figures is what those cost.

For each, a run gives:

- **p50** and **p95**: the milliseconds that half, and 95%, of the calls took at most
- **CPU**: the CPU time the Node process used for each call, on average, without Postgres's own. It includes Node's background threads, which compile code and collect garbage, and it's a mean, so it can be above p50
- **queries**: how many queries it sends, counted at the `pg` client

Each figure also has its ratio to raw `pg`'s: `2.00x` is twice as much.

Some figures need care:

- **A p95 doesn't rank the ORMs.** It moves too much between rounds, so compare p50s.
- **CPU leaves out work an ORM hands to Postgres.** Drizzle's two-level load is one query that builds the JSON there, so its CPU is low, and its p50 shows the whole cost.
- **An insert waits for the disk.** The slower the disk, the closer every insert's ratio is to 1.

## On D1

D1 is across the network from a Worker, so how many times an ORM goes there can matter more than its own speed. This checks the same operations on D1 and counts what each contender sends:

```sh
vp run bench:d1
```

It needs no Cloudflare account. Each contender is a Worker of its own, in `contenders/d1/`, bundled by Wrangler as a deploy would bundle it and run in Miniflare. They share a local D1 database of 1,000 authors, 10 posts each, and 5 comments on each post. The baseline is SQL written by hand on the D1 binding.

- **queries**: how many queries it sends
- **round trips**: how many times it goes to D1. A `batch()` is one, however many queries it holds

Every operation takes every contender one query and one round trip, except `load-two-levels`:

| `load-two-levels` | Queries | Round trips |
| ----------------- | ------- | ----------- |
| `d1`              | 3       | 1           |
| `arbor`           | 3       | 1           |
| `drizzle`         | 1       | 1           |
| `prisma-7`        | 8       | 8           |

Prisma sends one query for each association, with the keys of the records above it bound as values. D1 allows 100 in a query, and Prisma leaves room for 96 keys, so the comments of 500 posts take six. The raw binding, Arbor and Drizzle find them with subqueries instead.

Two contenders differ from their Postgres versions in how they keep a date. Prisma's D1 adapter writes it as ISO text and has no option for another form, so every contender does. Drizzle has no mode for that, so its schema has a custom type.

It times nothing: a local D1 has no network to cross. The next command does.

### Time them on Cloudflare

This times the same Workers, deployed beside a real D1 database, then opens the page of the run:

```sh
vp run bench:d1:remote
```

It checks and counts the contenders locally first. Then it creates a database and the four Workers, times each operation 90 times for each contender, and deletes them all. It deletes them when a run fails and when you press Ctrl-C too. Your computer does the deleting, so keep it on and online until it says `Deleted`. The command stops a Mac from going to sleep by itself, but not when you close the lid. If it's cut off, the next run an hour or more later deletes what's left. A run stops after 45 minutes.

Set it up once:

1. In Cloudflare's dashboard, make an API token for the one account, with Account → **D1** → Edit and Account → **Workers Scripts** → Edit. The account needs a `workers.dev` subdomain, which its Workers & Pages page sets up, and room for one more database: the Free plan allows 10.
2. Set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in your shell.

The token can change every Worker and database in the account. The command changes only its own, whose names are `arbor-bench-`, the time it started and six random characters. While it runs, its Workers are on the public internet, but answer only requests with a token made for the run.

**It fits the Workers Free plan.** The database has 300 authors rather than 1,000, since a day allows 100,000 rows written and this writes about 42,000. It also reads about 2 million of the day's 5 million. The account's other Workers share those limits, and fail for the rest of the day once they're used up, so it won't start a run that needs more than half. Two runs in a day use nearly all of them. A request on that plan has 10 ms of CPU time. A contender that goes over that, or over its memory, three times in an operation is shown as over the limit, with no time.

**How it times:**

- The database is in western North America. D1 chooses the data center, so the Workers are placed only once it says which, as near as Cloudflare allows. The page gives both places and the round trip between them, which should be a few milliseconds. That suits an ORM that makes many round trips: further away, each costs more.
- A timing is one request: opening the ORM, as its documentation does for each one, then the operation. The first request to each copy of a Worker is left out, since it also pays for starting up.
- A deployed Worker's clock moves only when it waits for something. So each timing ends with a tiny query, which catches what the ORM does with its last result. The run's median round trip, timed with a second tiny query, is then taken off.
- The clock counts whole milliseconds. The p50 and p95 are worked out from how many timings are at each one, so a p50 is good to about 0.2 ms, and a p95, which rests on the few slowest, to less. ORMs within 0.2 ms share a place, and for a small time, its milliseconds say more than its ratio.
- A Worker can't read its own CPU time, so there's none.

`--samples 50` times each operation less often, and `--file <path>` names the file. `--no-open` leaves the page unopened. The network is shared, so [compare several runs](#how-far-to-trust-a-difference) here too. `bench:agreement` leaves out a contender that was over the limit in one of them.

## How a run works

1. It creates a database and seeds it with 10,000 authors, 10 posts each, and 5 comments on each post.
2. It checks that every contender returns raw `pg`'s result in full, leaves the same rows and sends the queries its file says. A difference stops the run before anything is timed.
3. It runs 5 rounds to warm up, then 30 timed ones. A round goes through the operations in the order above. At each one, every contender has a turn, in a new random order, with the same inputs. The order is new for each run too, and the inputs never change. The first calls of each turn aren't timed.
4. Before each turn that writes, it puts the seeded rows back.
5. It writes one JSON file with the figures, every version, the machine, Postgres's version and settings, the commit and the date, then drops the database. It makes a web page of the file, beside it.

Each contender runs in a Node process of its own, and one operation runs at a time, so this measures how long a call takes, not how many a server can handle at once. All have a pool of 10 connections, though one is enough here.

Each ORM runs with its documented defaults. So none uses prepared statements, which some offer as an option, and Prisma loads associations with a query for each. Prisma's docs say its `join` strategy, a preview feature in version 7, is faster in most cases, so an app that turns it on may see other figures. Each process has `NODE_ENV=production`, as a deployed app does, since Prisma does more work on every call without it. The database's time zone is UTC, because Prisma 7's adapter reads a `timestamptz` as UTC whatever its offset.

## Run it

With Docker running, from the repository's root:

```sh
vp run bench
```

It starts the benchmarks' own Postgres, which writes durably to disk as an app's does, and builds Arbor and installs the contenders. Then it compares them, opens the page of the run, on macOS and Linux, and removes the server with its data. It removes the server if the run fails or you stop it too, but leaves one that was already running.

Close other apps and plug a laptop in: a busy machine changes the figures. `--rounds 100` takes more samples, and `--file <path>` names the file, which otherwise goes in `tools/benchmarks/results/`, where git ignores it. `--no-open` leaves the page unopened.

For several runs on one server, start it, run `bench:compare` for each, then remove it:

```sh
docker compose up --detach --wait postgres-bench
vp run bench:compare
docker compose rm --stop --force --volumes postgres-bench
```

`bench:compare` takes `--rounds` and `--file` too, and opens the page only with `--open`. To use another server, set `BENCHMARK_DATABASE_URL` for it. The server's user must be able to create databases.

The page has the same name as the JSON file, ending in `.html`. It charts each operation's p50 or CPU time, and has every figure in a table. To make one from an earlier run:

```sh
vp run bench:report tools/benchmarks/results/<run>.json
```

It gives each ORM its place, from the fastest, but none to raw `pg`, which they all run on. ORMs within 3% of the fastest in a place by p50, or 10% by CPU time, share it. Those margins only keep near-equal figures from looking settled. A place can still change from one run to the next, so [compare two runs](#how-far-to-trust-a-difference) before trusting one.

Its headings use Bogue Light where that font is installed, and a serif elsewhere, because its license keeps it out of the page. The page also asks the docs site's font server for it, which refuses a page opened from a folder.

## Run it on a Hetzner server

A laptop is busy with other work, so its figures move. This runs the comparison five times on a Hetzner Cloud server made for it, then deletes the server:

```sh
vp run bench:hetzner
```

The server is a CCX33 with 8 dedicated vCPUs, which Hetzner bills by the hour. Postgres gets half of its cores and the benchmarks the other half. The server gets the commit you have checked out, pushed or not. Each run's JSON file and page are copied to a folder in `tools/benchmarks/results/`.

Set it up once:

1. In [Hetzner's console](https://console.hetzner.com), make a project only for this, so its token can't reach anything else. Set a billing alert too.
2. Make an API token in that project that can read and write.
3. Install Hetzner's CLI, with `brew install hcloud` on a Mac, and give it the token: `hcloud context create arbor-bench`.

`--runs 3` and `--rounds 100` change how much it measures, `--location fsn1` changes where the server is, and `--folder <path>` names the folder.

It deletes the server when a run fails, when you press Ctrl-C and after three hours. Your computer does the deleting, so keep it on, online and awake until it says `Deleted`. If it never says that, list what's left with `hcloud --context arbor-bench server list`, and delete it. The command stops a Mac from going to sleep by itself, but not when you close the lid. It won't start while an earlier run's server exists.

Two servers of the same plan can differ several times over in speed. Compare the ORMs with each other within a run, never one server's times with another's.

## How far to trust a difference

Run it twice or more, then see how far apart the runs' p50s are:

```sh
vp run bench:agreement tools/benchmarks/results/<first>.json tools/benchmarks/results/<second>.json
```

Trust which of two contenders is faster only if it's the same one in every run, on two servers or more, and don't trust a gap smaller than the largest difference this prints. The margins for a shared place on the page aren't a tolerance.

How far runs differ depends on the server, even with the same plan and CPU model. On 2026-12-24, five runs on one CCX33 had p50s up to 27% apart, and five on another no more than 6%. The first server was also several times slower at the shortest operations. On 2026-12-27, all five servers were of the slower kind, with some p50s up to 53% apart, though most of the ORMs' orders held on all five. So if the runs' p50s are more than about 10% apart, run it again for another server. When a steadier one doesn't turn up, publish several servers' runs, and say how far apart they were. Of the 15 pairs of ORMs, 12 kept their order in all ten runs. The p95s and CPU times move more.

## Publish results

Results aren't published until they've been reviewed. Those that have been are in `published/`, in a folder named for the day the runs started, with a file for each run on each server. The other sessions of 2026-12-24 aren't there, because they measured older builds of Arbor. The guide's [Benchmarks page](<../../site/docs/(background)/benchmarks.md>) shows them.

Measure again when Arbor or another ORM has a major release:

1. Run it on two Hetzner servers or more.
2. Once the figures are reviewed, add their folder to `published/`.
3. Update the page's tables, versions, date, and text. State an order only if it held in every run.
4. Update `tests/unit/docs-benchmarks.test.ts`, which works the page's tables and main claims out again.

## Check the contenders

```sh
vp run bench:install
vp run bench:types
vp run test:benchmarks
```

These need `postgres-bench` too. They check results, rows and queries on a small database, and never speed. CI runs them when this folder or `tests/benchmarks` changes.

## Credit

The range of operations follows [Prisma's orm-benchmarks](https://github.com/prisma/orm-benchmarks).
