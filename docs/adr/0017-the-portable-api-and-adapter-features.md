# The portable API is what every adapter can do, and the rest comes from the adapter

Anything imported from `@forestfuture/arbor` works on every adapter (#260). A feature only one database has is exported by that adapter's entry (ADR-0019): `withSession` from `@forestfuture/arbor/d1`. Adapters may report internal capabilities to the core, but apps never branch on them.

We chose this over a `Database` type generic over its capabilities, and over methods that exist everywhere and throw where they aren't supported. A generic would spread through `Model` and `Relation` for little gain, and a throwing method moves a compile-time fact to production. An adapter's import also makes lock-in easy to find: search for it.

D1 sets the limit. It has no interactive transactions, only `batch()`, so a portable atomic write is a list of statements declared up front. That maps to `BEGIN … COMMIT` on Postgres, while a `transaction(async () => { … })` block can't map back to D1. So the batch stays the portable transaction. A block that queued writes and sent them at the end would look portable, but `save()` would resolve before anything was written, which breaks ADR-0009.

Adapters promise the same API and contract behavior, not identical results. Each database keeps its own semantics, such as NULL ordering and `LIKE` case-sensitivity. Normalizing them would fight indexes and never end, and Rails leaves them too.

## Consequences

- **Allowed differences are written down.** The conformance suite holds the list, and each adapter's docs repeat it.
- **Raw `sql` fragments aren't portable** (ADR-0006). A fragment using one database's functions stays there.
- **A save in stages isn't atomic on any adapter.** With keys the database assigns, a save with autosaves writes in stages, and a failed stage leaves the earlier ones written. Postgres and MySQL could run the stages in one transaction, but the portable API doesn't, so a save behaves the same everywhere. Keys made in code (ADR-0013) stay the way to get an atomic save.
- **A Postgres batch gets its own client.** On a shared client, a concurrent write joins the batch's transaction, reports success, and is lost in a rollback.
- **A `/sqlite` batch is synchronous** (#692): its writes run in one `BEGIN IMMEDIATE` … `COMMIT`, and a group of reads in one `BEGIN` … `COMMIT`, so nothing else on the process's one connection runs inside either, and no transaction is held across an await.
- **A `/mysql` batch is a transaction on a connection of its own** (#697), as on Postgres: `START TRANSACTION` … `COMMIT`, rolled back on any error, and a deadlock isn't tried again. MySQL's rows are read back inside it, and its stale guard is checked before its `COMMIT` (ADR-0024).
- **Read batches are plain queries on Postgres**, since Hyperdrive holds a connection for a transaction's length. "One round trip" is a D1 promise, and a `paginate` count can briefly disagree with its rows on Postgres.

## Amended (#359, 2026-11-28)

Interactive transactions are left out on every adapter, Postgres and MySQL included, so the Postgres adapter won't export the `transaction` this record first expected. The batch stays the portable way to write atomically.
