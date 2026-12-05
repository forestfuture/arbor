# An Active Record core with one adapter per database

**Superseded in part by ADR-0019**: the adapters ship inside `@forestfuture/arbor`, as its `/d1` and `/postgresql` entries, and the command finds a project's adapter in its `arbor.jsonc`.

**Amended by ADR-0026**: an adapter names its family's writer instead of holding a SQL dialect, and the core no longer assumes `RETURNING` or `ON CONFLICT`.

**Amended by #689**: finding a Model's database is the core's `DatabaseLookup`, exported from `/adapter`, which each adapter subclasses with how it keys a binding and opens its own database; `onlyRequested` and `workersEnv` leave `/adapter`.

**Amended by #692**: `/sqlite` is the third adapter, and the first outside the Worker runtime, to test the adapter interface. `/adapter` gains `sqliteConstraintFailure` and `sqliteMissingTable`, which read SQLite's errors for D1 and `/sqlite` alike.

**Amended by #697**: `/mysql` is the fourth adapter, and the first whose database has no `RETURNING`, so its writer reads a write's rows back (ADR-0026). The `Adapter` gains `datetimeText`, how its database takes a datetime: ISO text, or UTC text with no zone for MySQL's `DATETIME`. Its driver converts a bound value with the core's `boundValueAs`, so `onQuery` shows ISO text on every adapter.

**Amended by #786**: `datetimeText` moves from the `Adapter` to its writer (ADR-0026), as `realsInJson` did in #775, so an adapter built on `MysqlWriter` can't send its bulk rows' datetimes in another form than its lists'.

**Amended by #691**: what a family's plugins share is the core command's, exported from `/cli`, since plugins can't import each other: SQLite's schema reading, conventions, `CHECK (… IN …)` reader and migration SQL, in `cli/sqlite/`, which D1's plugin and the coming `/sqlite` plugin both use; and one migration runner rule, which each plugin whose migrations the command applies supplies with its lock, its transaction and its version column's type. The command records applied migrations in `schema_migrations` unless a plugin names its own record, as D1's names Wrangler's `d1_migrations`.

The library splits into `@forestfuture/arbor`, which holds Models, Relations, validations, callbacks and associations, and one adapter per database: `@forestfuture/d1-record` and `@forestfuture/pg-record` (#260). An adapter holds its driver, its SQL dialect, its type mapping, its constraint errors and its schema reader. The generated schema names the adapter, so regenerating it moves an app to another database with its Models and application code unchanged.

The reason is lock-in. An app on d1-record that outgrew D1 had no way forward except rewriting its data handling, yet most of the library never depended on D1.

The public API stays Active Record: a record saves itself. We looked at Data Mapper, where a separate object saves it (`userRepository.save(user)`). It keeps classes and tables independent of each other, which isn't the problem here. Attributes come straight from the schema (ADR-0010), and moving databases doesn't need a different API, only a layer beneath the one people already call. A strict reading of Fowler wouldn't call that layer a Data Mapper, because a record still knows how to save itself.

Adapters are pure adapters, with the core as a peer dependency. Re-exporting the core from each one would have kept old imports working, but could install two copies of it, and the library relies on `instanceof` and symbols.

## Consequences

- **A breaking release.** Imports change, and `npx d1-record` becomes `npx active-record`. The library is pre-1.0, so a release note covers it, with no deprecated aliases.
- **D1 and Postgres only.** The core may assume `RETURNING` and `ON CONFLICT`, which leaves MySQL out until someone needs it.
- **One version.** All packages share a version, since the adapter interface is unstable until a third adapter has tested it.
- **One command.** A single `arbor` command finds its adapter from `package.json`, so scripts survive a swap. Adapters supply what differs per database as plugins. (It was `active-record`, with `ffar` for short, until ADR-0025.)
- **Every adapter is tested for real.** ADR-0002's rule now covers each adapter, through a conformance suite.
- **Amends** ADR-0009 (writes resolve to a neutral result), ADR-0010 (schema reading is per adapter), ADR-0011 and ADR-0015 (the base class imports from the core), and ADR-0012 (finding a Model's database moves behind the adapter).
