---
title: Benchmarks
description: "Arbor adds less than 0.2 ms to finding a record or loading a page of them, about as much as Drizzle and less than Prisma."
seo:
  description: "How much time Arbor adds to a database query beside Drizzle, Prisma, and the raw pg driver, with the method, the versions, and how to run it yourself."
---

## The short answer

Arbor adds less than 0.2 ms to finding a record or loading a page of 10, about as much as Drizzle and less than Prisma. A trip to a database on another machine often takes longer than that.

It adds more when a query returns thousands of records, because each row becomes a record. Loading 1,000 took about 1.2 ms longer than the driver alone, and saving a new record about 0.4 ms longer.

## When to choose something else

- **Your app mostly loads thousands of rows at a time.** Drizzle added less than Arbor to loading 1,000 records in all 30 runs below.
- **Your app mostly loads large trees of associations on Postgres.** Prisma was faster than Arbor in all 30 runs.
- **Your app mostly inserts, one row after another.** Arbor added the most of the three in all 30 runs, typically 0.1 to 0.2 ms more than Drizzle.
- **You only need rows, not records.** For one heavy query, write [a raw statement](./raw-statements) and keep your Models for the rest.

## What the time buys

All three return values with their types. Drizzle and Prisma return them in plain objects. Arbor returns records, which also track their changes and have your Model’s methods.

Saving a record also runs its [validations](./validations) and [callbacks](./callbacks). They took too little time to measure here.

## Time added to each query

Each figure is the time an ORM adds to the raw `pg` driver on Postgres, in milliseconds. Lower is better.

| Operation                                            | `pg` alone | Arbor adds | Drizzle adds | Prisma adds |
| ---------------------------------------------------- | ---------- | ---------- | ------------ | ----------- |
| Find one record by its key                           | 0.30 ms    | 0.15       | 0.15         | 0.28        |
| Load a page of 10, filtered and sorted               | 0.47 ms    | 0.18       | 0.19         | 0.26        |
| Load 1,000 records                                   | 2.17 ms    | 1.17       | 0.80         | 1.09        |
| Load 50 authors, their 500 posts, and 2,500 comments | 5.46 ms    | 5.33       | 7.99         | 4.16        |
| Insert one record                                    | 0.63 ms    | 0.38       | 0.17         | 0.26        |
| Create one record, with validations and callbacks    | 0.63 ms    | 0.39       | —            | —           |

- **Finding a record:** Arbor and Drizzle are too close to separate.
- **Loading associations:** Drizzle’s time varied the most, adding from 5.32 to 10.65 ms.
- **Loading 1,000 records, and inserting:** the driver’s own times varied most here, so the amounts are rougher.
- **Creating a record:** only Arbor has validations and callbacks, so the others have no figure. The row is compared with the driver’s plain insert.

## The same on a faster server

Servers on the same plan differ. Three days earlier, one ran the shortest queries about four times faster. It was steadier too, with each figure within 8% from run to run, where some on the other servers moved by up to 53%. There, the order changed for associations:

| Operation                                            | `pg` alone | Arbor adds | Drizzle adds | Prisma adds |
| ---------------------------------------------------- | ---------- | ---------- | ------------ | ----------- |
| Find one record by its key                           | 0.07 ms    | 0.03       | 0.03         | 0.07        |
| Load a page of 10, filtered and sorted               | 0.12 ms    | 0.05       | 0.05         | 0.07        |
| Load 1,000 records                                   | 1.47 ms    | 0.89       | 0.00         | 0.65        |
| Load 50 authors, their 500 posts, and 2,500 comments | 4.23 ms    | 3.80       | 3.13         | 3.49        |
| Insert one record                                    | 0.23 ms    | 0.15       | 0.04         | 0.08        |
| Create one record, with validations and callbacks    | 0.23 ms    | 0.14       | —            | —           |

Drizzle was the fastest at loading associations in all five runs there, and Arbor the slowest. Drizzle also added almost nothing to loading 1,000 records. These runs used a build of Arbor from just before 0.19.6. That day’s other sessions aren’t shown, because they measured older builds.

## Round trips on D1

On D1, each round trip crosses the network, so the number of trips matters more than the time an ORM adds. Fewer is better.

| Operation                                            | Arbor | Drizzle | Prisma |
| ---------------------------------------------------- | ----- | ------- | ------ |
| Find one record by its key                           | 1     | 1       | 1      |
| Load a page of 10, filtered and sorted               | 1     | 1       | 1      |
| Load 1,000 records                                   | 1     | 1       | 1      |
| Load 50 authors, their 500 posts, and 2,500 comments | 1     | 1       | 8      |
| Insert one record                                    | 1     | 1       | 1      |

Arbor [preloads](./preloading) associations with one query for each level, three here, and sends them in one batch. Drizzle sends one query. Prisma sends 8, because it binds the keys of the 500 posts and D1 allows 100 values in a query. With fewer records, it sends fewer.

These are counts from a local D1 database. We also timed all three on deployed Workers. Prisma was far slower at loading associations, and the other differences were too small to rank.

## How it was measured

- **When:** December 27 and 28, 2026 (UTC), with Arbor 0.19.6, Drizzle 0.45.4, Prisma 7.10.1, and `pg` 8.23.1, on Node.js 24.24.0.
- **Where:** five Hetzner CCX33 servers, each with 8 dedicated AMD EPYC vCPUs. Postgres 17.11 ran on the same server, with half of the vCPUs, so no network time is included.
- **Postgres’s settings:** the defaults, with `shared_buffers` raised to 1 GB. Every insert waits for the disk.
- **What:** 10,000 authors, each with 10 posts, and 5 comments on each post. A check makes sure that every ORM returns the same data.
- **Each ORM’s settings:** its documented defaults, so none uses prepared statements. Prisma’s `join` strategy, a preview feature, is off. Its docs say it’s faster in most cases.
- **How:** five runs on each server, with the ORMs taking turns in a random order. The driver’s time is the median of the 25 runs’ medians, and each ORM’s is the median of what it added in each run.

Your figures will differ with your hardware. An order that held in every run tells you more than the times themselves.

The raw data of [these runs](https://github.com/forestfuture/arbor/tree/main/tools/benchmarks/published/2026-12-27) and [the faster server’s](https://github.com/forestfuture/arbor/tree/main/tools/benchmarks/published/2026-12-24), with p95 and CPU times, and the [code for each ORM](https://github.com/forestfuture/arbor/tree/main/tools/benchmarks) are in the repository. If an ORM’s code could be faster, [open an issue](https://github.com/forestfuture/arbor/issues).

## Running it yourself

In a clone of the repository, with [Vite+](https://viteplus.dev) installed and Docker running:

```sh
vp install
vp run bench
```

It writes the figures to a JSON file and a page you can open in a browser.
