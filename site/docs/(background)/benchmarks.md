---
title: Benchmarks
description: "How much time Arbor adds to a query, beside Drizzle, Prisma, and the database driver alone."
seo:
  description: "How much time Arbor adds to a database query beside Drizzle, Prisma, and the raw pg driver, with the method, the versions, and how to run it yourself."
---

## The short answer

Arbor adds less than 0.2 ms to finding a record or loading a page of 10, about the same as Drizzle and less than Prisma. A network trip to a database usually takes longer than that.

It adds more when a query returns thousands of records, because each row becomes a record. Loading 1,000 took about 1.2 ms longer than the driver alone, and saving a new record about 0.4 ms longer.

## When to choose something else

- **Your app mostly loads thousands of rows at a time.** Drizzle adds the least when loading 1,000 records.
- **Your app mostly inserts, one row after another.** Arbor adds the most of the three to an insert, by about 0.2 ms over Drizzle.
- **You only need rows, not records.** For one heavy query, write [a raw statement](./raw-statements) and keep your Models for the rest.

## What the time buys

A row that Arbor loads is a record, with its attributes cast to their types, its changes tracked, and its associations ready to load. Saving one runs its [validations](./validations) and [callbacks](./callbacks). With a query builder, your app does that work itself, and these figures leave it out.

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
- **Loading 1,000 records, and inserting:** the driver’s own times varied most here, so the amounts are rougher. Drizzle still beat Arbor at both in all 25 runs.
- **Loading associations:** Prisma was fastest in all 25 runs. On a [faster server three days earlier](https://github.com/forestfuture/arbor/tree/main/tools/benchmarks/published/2026-12-24), Drizzle was fastest in all five.
- **Creating a record:** only Arbor has validations and callbacks, so the others have no figure. The row is compared with the driver’s plain insert.

## Round trips on D1

On D1, each round trip crosses the network, so the number of trips matters more than the time an ORM adds. Fewer is better.

| Operation                                            | Arbor | Drizzle | Prisma |
| ---------------------------------------------------- | ----- | ------- | ------ |
| Find one record by its key                           | 1     | 1       | 1      |
| Load a page of 10, filtered and sorted               | 1     | 1       | 1      |
| Load 1,000 records                                   | 1     | 1       | 1      |
| Load 50 authors, their 500 posts, and 2,500 comments | 1     | 1       | 8      |
| Insert one record                                    | 1     | 1       | 1      |

Arbor loads associations with one query for each level, and sends them together as a batch. We also timed all three on deployed Workers. Arbor and Drizzle were too close to rank.

## How it was measured

- **When:** December 27, 2026, with Arbor 0.19.6, Drizzle 0.45.4, Prisma 7.10.1, and `pg` 8.23.1, on Node.js 24.24.0.
- **Where:** five Hetzner CCX33 servers, each with 8 dedicated AMD EPYC cores. Postgres 17.11 ran on the same server, with half of the cores, so no network time is included.
- **What:** 10,000 authors, each with 10 posts, and 5 comments on each post. Each ORM’s code follows its own documentation, and a check makes sure they all return the same data.
- **How:** five runs on each server, with the ORMs taking turns in a random order. The driver’s time is the median of the 25 runs’ medians, and each ORM’s is the median of what it added in each run.

Your figures will differ with your hardware. The faster server, on the same plan, ran the shortest queries four times faster, and Arbor 0.19.5 added about 0.03 ms to finding a record there. The differences between ORMs tell you more than the times themselves.

The [raw data](https://github.com/forestfuture/arbor/tree/main/tools/benchmarks/published/2026-12-27), with p95 and CPU times, and the [code for each ORM](https://github.com/forestfuture/arbor/tree/main/tools/benchmarks) are in the repository. If an ORM’s code could be faster, [open an issue](https://github.com/forestfuture/arbor/issues).

## Running it yourself

In a clone of the repository, with Docker running:

```sh
vp install
vp run bench
```

It writes the figures to a JSON file and a page you can open in a browser.
