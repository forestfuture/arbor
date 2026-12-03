# Better Auth's adapter operations on Arbor's API

Research for the ticket [Map Better Auth's adapter operations onto Arbor's API](https://github.com/forestfuture/arbor/issues/731), on the map [Map: a Better Auth adapter](https://github.com/forestfuture/arbor/issues/728).
It builds on [Research Better Auth's adapter contract](https://github.com/forestfuture/arbor/issues/729) (branch `research/better-auth-adapter-contract`, `docs/research/better-auth-adapter-contract.md`) and [Research how Better Auth's existing adapters map onto an ORM](https://github.com/forestfuture/arbor/issues/730) (branch `research/better-auth-existing-adapters`).

Read on 2026-12-03.
Arbor was read at `main`, commit `33b03c3`; links to `packages/` and `docs/` are to that commit's files, by line.
Better Auth was read at `v1.7.29`, commit [`1e479e3`](https://github.com/better-auth/better-auth/tree/1e479e3ef6690fac21e8e17b81eef2794c808d60), where #729's findings needed a second look.

Claims marked **(probed)** were checked with a throwaway test run through the conformance harness (`tests/support/harness.ts`) on D1 (Miniflare), SQLite through node:sqlite and better-sqlite3, Postgres 17 and MySQL 8.4.
The test isn't committed.
It wasn't run on MariaDB, since the local server couldn't load the fixtures; the `/mysql` adapter sends MariaDB the same statements through `MariadbWriter`, which extends MySQL's writer.

## The question

Which of Better Auth's adapter operations does Arbor's portable API already serve, and where are the gaps?
For each operation, operator and value type: the Arbor API that serves it, whether it's atomic and exact on every database, and for each gap whether it needs a change to Arbor's public API, an `sql` fragment, or something the adapter can do alone.

The adapter writes through the application's own Models, uses only Arbor's portable public API (ADR-0017), and runs on every Arbor database and on Workers, Node and Bun.
Some tables have no Model, so the note also says what a path without one needs.

## The answer in brief

- **Most of the contract is served today.**
  `findOne`, `findMany`, `count`, `create`, `update`, `updateMany`, `delete` and `deleteMany` each map onto a Relation or record method, and eight of the eleven `where` operators map onto object conditions, comparisons and `whereNot`.
  Better Auth's flat `AND`/`OR` list maps onto `where(…).merge(a.or(b))` (probed).
  Nothing in the mapping needs a Node API, so it runs wherever the adapters run.
- **The three pattern operators and the case-insensitive mode have no Arbor API.**
  `contains`, `starts_with`, `ends_with` and `mode: "insensitive"` need an `sql` fragment, and no one fragment is exact on every database (probed).
  `LIKE … ESCAPE '!'` is portable syntax and takes `%` and `_` literally once escaped, but SQLite and D1 compare ASCII letters without regard to case, and MySQL follows the column's collation.
  An exact form needs SQL that differs by database family, which only a Writer can choose (ADR-0026).
  That is the one gap big enough for a ticket of its own: pattern conditions in Arbor's public API.
- **Exact counts and atomic guards come from bulk writes.**
  `updateAll`, `updateCounters` and `deleteAll` are one statement each, so the guard and the write are atomic, and each resolves to the rows its `WHERE` matched on every database (probed), MySQL included, where the driver's `FOUND_ROWS` makes an update that changes nothing still count.
  So Better Auth's `update` can return the row when nothing changed, and the factory's fallbacks for `consumeOne` and `incrementOne` work unchanged on top of them.
- **Record writes guard only the primary key.**
  A record's save or destroy matches its row by primary key, and a row another request deleted still "saves" (probed).
  Through records, `update` is not a compare-and-set and `updateMany`/`deleteMany` don't count exactly under concurrency, so the factory's fallbacks lose their atomicity if those two run through records.
  A `lockVersion` attribute changes that: a locked record's save or destroy whose row changed or vanished throws `StaleRecord` (probed), though bulk writes neither check nor bump the version.
- **A duplicate key reaches Better Auth recognizably.**
  `RecordNotUnique` carries the driver's error as `cause`, and Better Auth's `isUniqueViolation` recognizes it on every database, for a primary key and for a unique index (probed).
- **Names map through Better Auth's field keys.**
  Data keys and `where` fields arrive as column names, `select` and `sortBy` as field names; the factory's `getDefaultFieldName` turns a column back into its field key, and a field key is the natural Arbor attribute name.
  Arbor has no documented way to list a Model's attributes or find one by its column.
- **Value types fit with `supportsJSON` and `supportsArrays` set to `true`** when the Model's attributes are `json`, since Arbor serializes JSON itself.
  The keys Arbor's generators make by default don't fit Better Auth's IDs on Postgres (`UUID`) and MySQL (`CHAR(36)`, too short for 43 characters).
- **A table with no Model can be served through public API alone**: a Model built at runtime with `Model.define({...})`, its `table` and columns set from Better Auth's schema, used through an explicit `db.model(…)`.
- **No interactive transaction exists on any adapter**, so `transaction: false`, as Better Auth already does on D1.

## How the adapter talks to Arbor

### Names

The factory hands every `CustomAdapter` method table and column names, and `modelKey`, Better Auth's schema key (#729).
The keys of `create`'s and `update`'s data and each `where` clause's `field` are column names; `select` and `sortBy.field` are schema field names.
The factory also gives the adapter `getFieldName` (field to column) and `getDefaultFieldName` (column to field) (#729).

Arbor's queries and writes take attribute names, never column names: object conditions, `order`, `select`, `build`, `create` and `updateAll` all refuse an unknown attribute with `UnknownAttribute` ([contract L485](../contract.md#L485)).
An attribute is camelCase over a snake_case column (ADR-0004), and Better Auth's field keys are camelCase (`emailVerified`, `userId`).
So the mapping the public API allows is:

- **Field key to attribute.** Turn each column the factory gives into its field key with `getDefaultFieldName`, and use the field key as the attribute name; `select` and `sortBy` are field keys already.
  This works whatever the physical names are, since the Model's attributes, not Better Auth, decide the columns.
  The app's `fields` and `modelName` renames in its Better Auth options then matter only to what `createSchema` writes.
- **Attribute to output.** Read a record with `attributes()` ([model.ts:755](../../packages/arbor/src/model.ts#L755)), keyed by attribute, and key each value by `getFieldName`'s column, which is what the factory's `transformOutput` reads (#729).
- **Column to attribute** has no public API.
  `Model.attributeDefinitions` ([model.ts:205](../../packages/arbor/src/model.ts#L205)), a map from attribute name to `{ type, column, … }` ([metadata.ts:219](../../packages/arbor/src/metadata.ts#L219)), is declared on `Model`, but the contract never names it and no conformance test covers it, and its value type isn't exported.
  Mapping by column would need it made public, or something like it.
- **Checking a Model has Better Auth's fields** can use `Model.typeForAttribute(name)` ([model.ts:379](../../packages/arbor/src/model.ts#L379)), which throws `UnknownAttribute` for a name the Model lacks ([contract L422](../contract.md#L422)).
  That lets the adapter fail early, naming the table and fields, as a community adapter does (#730).

A Model's **default scope** starts every Relation the adapter builds from it: reads, counts, `updateAll` and `deleteAll` see only its rows, and new records take its equality values ([contract L883–884](../contract.md#L883)).
`Model.unscoped()` ([model.ts:415](../../packages/arbor/src/model.ts#L415)) starts without it.
Whether Better Auth should see a soft-deleted user is a decision, not a gap.

### Values

The `supports*` flags are adapter-wide (#729).
Arbor casts what it's given and returns JavaScript values ([contract L355–391](../contract.md#L355)), so:

| Flag                 | Setting for Arbor            | Why                                                                                                                                                                                                                                                                                             |
| -------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `supportsBooleans`   | `true`                       | A `boolean` attribute casts `true`/`false` (and `1`/`0`, `"true"`/`"false"`) and reads back a boolean on every database ([contract L360](../contract.md#L360)).                                                                                                                                 |
| `supportsDates`      | `true`                       | A `datetime` attribute takes a `Date` and reads one back.                                                                                                                                                                                                                                       |
| `supportsJSON`       | `true` for `json` attributes | With `false`, the factory writes JSON text, and a `json` attribute would store that string as a JSON string, encoded twice ([factory.ts L264–272](https://github.com/better-auth/better-auth/blob/1e479e3ef6690fac21e8e17b81eef2794c808d60/packages/core/src/db/adapter/factory.ts#L264-L272)). |
| `supportsArrays`     | `true` for `json` attributes | Arbor has no array type; a `string[]` or `number[]` field is a `json` attribute holding the array.                                                                                                                                                                                              |
| `supportsNumericIds` | `true`                       | Under `generateId: "serial"`, an `integer` key the database assigns is read back by `RETURNING`, or MySQL's insert ID.                                                                                                                                                                          |
| `supportsUUIDs`      | either                       | `true` leaves `id` out of `create`, and a `uuid` attribute with `generateId: true` makes it in code.                                                                                                                                                                                            |

Where an app's Model keeps one array field as a `string` attribute instead, the adapter can convert that field itself, since it knows each attribute's type from `typeForAttribute` (`customTransformInput` and `customTransformOutput` are per field, #729).

The factory drops `undefined` values before the adapter sees them ([factory.ts L297–300](https://github.com/better-auth/better-auth/blob/1e479e3ef6690fac21e8e17b81eef2794c808d60/packages/core/src/db/adapter/factory.ts#L297-L300)), which matters because Arbor refuses `undefined` in every write and condition ([contract L359](../contract.md#L359), [L1868](../contract.md#L1868)).

## The operations

Every Relation method below is also a static of every Model, and `db.model(Model)` gives a Relation on an explicit Database ([database.ts:33](../../packages/arbor/src/database.ts#L33)).
"Atomic" means one statement or one atomic batch; "exact" means the count or result is right under concurrent writers.

| Better Auth                       | Arbor                                                                                                                                                                                                                                                                                | Atomic and exact on every database?                                                                                                                                                                                                                                                                         | Gap                                                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `findOne`                         | `where(…)` then `take()` ([relation.ts:578](../../packages/arbor/src/relation.ts#L578)), no order, as Better Auth allows; or `first()` ([L565](../../packages/arbor/src/relation.ts#L565)), by primary key                                                                           | One `SELECT`.                                                                                                                                                                                                                                                                                               | None.                                                                                                                  |
| `findMany`                        | `where(…).order({ [attr]: dir }).limit(n).offset(m)` ([L225](../../packages/arbor/src/relation.ts#L225), [L248](../../packages/arbor/src/relation.ts#L248), [L252](../../packages/arbor/src/relation.ts#L252)), then `toArray()` ([L753](../../packages/arbor/src/relation.ts#L753)) | One `SELECT`. NULLs sort last ascending on Postgres and text sorts by collation on Postgres and MySQL (allowed differences `null-ordering`, `text-collation`); `order({ x: { direction, nulls } })` pins NULLs ([contract L1911](../contract.md#L1911)).                                                    | None; Better Auth doesn't say where NULLs sort.                                                                        |
| `select`                          | `select(...attrs)` ([L257](../../packages/arbor/src/relation.ts#L257)); the primary key is always loaded ([contract L2165–2167](../contract.md#L2165)), which the fallbacks need                                                                                                     | Yes.                                                                                                                                                                                                                                                                                                        | Adapter maps field keys; reading an unselected attribute throws `MissingAttribute`, so read `attributes()` only.       |
| `count`                           | `where(…).count()` ([L598](../../packages/arbor/src/relation.ts#L598))                                                                                                                                                                                                               | One `SELECT COUNT`.                                                                                                                                                                                                                                                                                         | None.                                                                                                                  |
| `create`                          | `create(attrs)` / `createOrThrow(attrs)` ([L472](../../packages/arbor/src/relation.ts#L472), [L477](../../packages/arbor/src/relation.ts#L477)): validations, callbacks, autosave; a given `id` is kept ([contract L429](../contract.md#L429))                                       | One insert with `RETURNING`, or MySQL's read-back in its transaction, so the row returned is the row stored.                                                                                                                                                                                                | None. `create` returns an unsaved record when refused; `createOrThrow` throws (see Errors).                            |
| `update` (one row, row or `null`) | Through a record: `take()`, then `updateOrThrow(attrs)` ([model.ts:679](../../packages/arbor/src/model.ts#L679)). In bulk: `take()` for the key, `where({ pk }).merge(guard).updateAll(attrs)` ([relation.ts:398](../../packages/arbor/src/relation.ts#L398)), then `find(pk)`       | Through a record: a save with nothing changed sends nothing and returns the record, as Better Auth wants; but the save matches the primary key only, and a row deleted meanwhile still saves (probed), unless the Model has `lockVersion`. In bulk: the guard is atomic and a no-op update counts (probed). | See "update as a compare-and-set".                                                                                     |
| `updateMany` (count)              | `where(…).updateAll(attrs)` ([L398](../../packages/arbor/src/relation.ts#L398)), no validations or callbacks; `[]` is every row                                                                                                                                                      | One `UPDATE`; resolves to the rows matched (probed).                                                                                                                                                                                                                                                        | None in bulk. Through records (`toArray()`, then `batch` of `b.save`) it's atomic but counts records loaded, not rows. |
| `delete` (nothing)                | `take()` then `destroy()` ([model.ts:691](../../packages/arbor/src/model.ts#L691)), callbacks and `dependent:` included; or `deleteBy(…)` ([relation.ts:456](../../packages/arbor/src/relation.ts#L456))                                                                             | One atomic batch per destroy.                                                                                                                                                                                                                                                                               | None.                                                                                                                  |
| `deleteMany` (count)              | `where(…).deleteAll()` ([L430](../../packages/arbor/src/relation.ts#L430)), no callbacks; or `destroyAll()` ([L442](../../packages/arbor/src/relation.ts#L442)), all or nothing with callbacks, resolving to the records                                                             | `deleteAll`: one `DELETE`, exact count (probed). `destroyAll`: atomic, but a row already gone still counts.                                                                                                                                                                                                 | None in bulk.                                                                                                          |
| `consumeOne`, `incrementOne`      | The factory's fallbacks, on `findOne`, `deleteMany` and `updateMany` served in bulk                                                                                                                                                                                                  | Yes, when `deleteMany` and `updateMany` are `deleteAll` and `updateAll` (see below).                                                                                                                                                                                                                        | None, unless those two run through records.                                                                            |
| `join`                            | Leave it to the factory, or one `where({ [to]: keys })` query per joined Model                                                                                                                                                                                                       | Reads only.                                                                                                                                                                                                                                                                                                 | Adapter alone; see Joins.                                                                                              |
| `transaction`                     | None: `false`                                                                                                                                                                                                                                                                        | —                                                                                                                                                                                                                                                                                                           | None on any adapter, by decision (ADR-0017, amended by #359).                                                          |

Affected-row counts come from each driver: D1's `meta.changes` ([d1/driver.ts:26](../../packages/arbor/src/adapters/d1/driver.ts#L26)), SQLite's `changes()` ([sqlite/driver.ts:95](../../packages/arbor/src/adapters/sqlite/driver.ts#L95)), `pg`'s `rowCount` ([postgresql/driver.ts:34](../../packages/arbor/src/adapters/postgresql/driver.ts#L34)), and mysql2's `affectedRows` ([mysql/driver.ts:44](../../packages/arbor/src/adapters/mysql/driver.ts#L44)).
SQLite and Postgres count every row an `UPDATE` matched, changed or not.
MySQL does so only with the client flag `FOUND_ROWS`, which the adapter leaves on for connections it opens ([contract L47](../contract.md#L47)) and mysql2 sets by default.
A mysql2 Pool the app builds keeps the app's flags, so one built without `FOUND_ROWS` would make an update that changes nothing count 0, and Better Auth's `update` return `null`.

### `where`

| Better Auth                            | Arbor                                                                                                                                                                                                                    | Exact on every database?                                                                                                                                                                                                                                                                                                                   | Gap                                                                                                                        |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `eq v`                                 | `where({ a: v })` ([relation.ts:154](../../packages/arbor/src/relation.ts#L154), [condition-values.ts:76](../../packages/arbor/src/condition-values.ts#L76))                                                             | Yes, but MySQL and MariaDB compare text in the column's collation, whose defaults ignore case (allowed difference `text-equality`, [allowed-differences.ts:73](../../tests/conformance/allowed-differences.ts#L73); probed: `"jane"` found `"Jane"`). A value that can't be cast matches nothing ([contract L1871](../contract.md#L1871)). | MySQL's exactness is the column's collation, so the migration's to choose.                                                 |
| `eq null`, `ne null`                   | `where({ a: null })`, `whereNot({ a: null })` ([contract L1874](../contract.md#L1874), [L1891](../contract.md#L1891))                                                                                                    | Yes: `IS NULL`, `IS NOT NULL`.                                                                                                                                                                                                                                                                                                             | None.                                                                                                                      |
| `ne v`                                 | `whereNot({ a: v })` ([relation.ts:161](../../packages/arbor/src/relation.ts#L161))                                                                                                                                      | `NOT (a = v)`, which leaves out NULLs, as SQL's `<>` does ([contract L1889–1890](../contract.md#L1889)); MySQL's collation as for `eq`.                                                                                                                                                                                                    | None.                                                                                                                      |
| `lt`, `lte`, `gt`, `gte`               | `where({ a: lt(v) })` ([comparisons.ts:40–55](../../packages/arbor/src/comparisons.ts#L40))                                                                                                                              | Yes for numbers, text, datetimes and bytes. A comparison with `null`, or on a `boolean` or `json` attribute, throws `TypeError` ([contract L1885–1886](../contract.md#L1885)).                                                                                                                                                             | Adapter alone: send a comparison with `null` to `none()`, since Better Auth's memory adapter matches nothing there (#729). |
| `in [..]`                              | `where({ a: [..] })`, the list bound as one value ([contract L1875–1880](../contract.md#L1875))                                                                                                                          | Yes; `[]` matches nothing. On a `json` attribute an array is read as a list of values, not one value.                                                                                                                                                                                                                                      | Adapter alone: an `eq` with an array on a `json` attribute is `where({ a: [array] })`.                                     |
| `not_in [..]`                          | `whereNot({ a: [..] })`                                                                                                                                                                                                  | Yes; `[]` matches every row, and NULLs are left out, as SQL's `NOT IN` does.                                                                                                                                                                                                                                                               | None.                                                                                                                      |
| `AND`, `OR`                            | `where(and…).merge(or₁.or(or₂)…)`: `or()` ([L205](../../packages/arbor/src/relation.ts#L205)) between Relations that differ only in conditions, `merge()` ([L216](../../packages/arbor/src/relation.ts#L216)) ANDs it on | Yes (probed): `("role" = ?) AND (("age" = ?) OR ("age" = ?))`, Better Auth's query-builder reading. Build the `or` side from bare `where`s, since `or()` refuses differing order, limit or select ([contract L1952](../contract.md#L1952)).                                                                                                | None.                                                                                                                      |
| `contains`, `starts_with`, `ends_with` | None                                                                                                                                                                                                                     | See below.                                                                                                                                                                                                                                                                                                                                 | An `sql` fragment, inexact; or a public-API change.                                                                        |
| `mode: "insensitive"`                  | None                                                                                                                                                                                                                     | See below.                                                                                                                                                                                                                                                                                                                                 | An `sql` fragment, inexact for non-ASCII on SQLite and D1; or a public-API change.                                         |

Condition values are cast as assigned values are, so `"true"` matches a boolean, `"42"` an integer, and an ISO string a datetime ([contract L1870](../contract.md#L1870)), and a normalization the Model declares applies to them too ([contract L467](../contract.md#L467)).

#### Patterns and case

Arbor has no condition for a substring, a prefix or a suffix: its comparisons are `gt`, `gte`, `lt`, `lte` and `between` ([comparisons.ts](../../packages/arbor/src/comparisons.ts)), and nothing in `src/` writes `LIKE`.
ADR-0017 lists `LIKE` case-sensitivity among the semantics each database keeps.
Hand-written conditions are `sql` fragments ([contract L1892](../contract.md#L1892)), and a fragment's SQL is sent as written, so it's portable only if every database reads it alike (ADR-0017).

What the probe found, with rows `Jane`, `jane`, `Émile`, `émile`, `50%_off` and `50 xoff`, on the fixtures' columns:

| Fragment                          | D1 and SQLite        | Postgres          | MySQL (fixture column, case-insensitive collation) |
| --------------------------------- | -------------------- | ----------------- | -------------------------------------------------- |
| `label LIKE 'j%'`                 | `Jane`, `jane`       | `jane`            | `Jane`, `jane`                                     |
| `label LIKE 'é%'`                 | `émile`              | `émile`           | `Émile`, `émile`                                   |
| `label LIKE '50%_%'` (unescaped)  | `50 xoff`, `50%_off` | the same          | the same                                           |
| `label LIKE '50!%!_%' ESCAPE '!'` | `50%_off`            | `50%_off`         | `50%_off`                                          |
| `lower(label) = lower('JANE')`    | `Jane`, `jane`       | the same          | the same                                           |
| `lower(label) = lower('ÉMILE')`   | `Émile` only         | both              | both                                               |
| `instr(label, 'jan') > 0`         | `jane`               | error: no `instr` | `Jane`, `jane`                                     |
| `substr(label, 1, 3) = 'jan'`     | `jane`               | `jane`            | `Jane`, `jane`                                     |

So:

- **Literal `%` and `_`.** Escaping them with a character of the adapter's choosing and `ESCAPE '!'` works on every database; `!` avoids the backslash, which MySQL reads as an escape inside a string literal.
  Better Auth's suite doesn't check `%` or `_` (#729), but its contract says the match is literal.
- **Case-sensitive patterns aren't portable.**
  `LIKE` ignores ASCII case on SQLite and D1 ([SQLite](https://www.sqlite.org/lang_expr.html#like)), respects it on Postgres ([Postgres](https://www.postgresql.org/docs/17/functions-matching.html#FUNCTIONS-LIKE)), and follows the column's collation on MySQL ([MySQL](https://dev.mysql.com/doc/refman/8.4/en/case-sensitivity.html)).
  The exact forms differ by family: `instr`, `GLOB` or `substr(…) = …` on SQLite, `strpos` or `LIKE` on Postgres, `LIKE` with a binary collation on MySQL.
  The adapter can't choose between them: ADR-0017 says apps never branch on an adapter's capabilities, and the public API doesn't say which family a Database is.
- **Case-insensitive comparisons are portable but not exact.**
  `lower(column) = lower(value)` and `lower(column) LIKE lower(pattern) ESCAPE '!'` run everywhere, but SQLite's `lower()` folds ASCII only ([SQLite](https://www.sqlite.org/lang_corefunc.html#lower)), so `Émile` and `émile` differ on SQLite and D1.
  Better Auth's own query-builder adapter writes the same `LOWER(col)` there (#729).
  A case-insensitive `in` or `not_in` through a fragment binds one value per item, where Arbor's own lists bind one value whatever their length, so a long list can pass D1's 100 bound values.
- **Who sends them.** Better Auth's admin plugin's `listUsers` sends `contains` (by default) or another operator from the request (#729).
  A code search of Better Auth's repository (2026-12-03) finds `mode: "insensitive"` only in adapters, the memory adapter and the test suite, and Better Auth lowercases an email itself before looking it up, then checks the row it got back against the address asked for, because "the database's equality may be looser than ours" ([internal-adapter.ts L1170–1197](https://github.com/better-auth/better-auth/blob/1e479e3ef6690fac21e8e17b81eef2794c808d60/packages/better-auth/src/db/internal-adapter.ts#L1170-L1197)).
  So no core flow needs the insensitive mode; the suite's 12 case-insensitive tests and its operator tests do.

A fragment matches Better Auth's query-builder adapter, quirks and all, and the adapter can write one today.
Exact pattern and case-insensitive conditions need Arbor to grow them, each Writer writing its family's form.

### `update` as a compare-and-set

Better Auth's `update` returns `null` when its `where` (an `id` plus a guard) no longer matches, and the row when it matches without changing anything (#729).

- **Through a record**, without a lock version: `take()` checks the guard when it reads, and the save then matches the primary key alone.
  Sequentially that's exact: the suite's test, an update whose guard no longer holds, finds nothing and returns `null`.
  Under concurrency the guard is checked before the write, not with it, and a row another request deleted still saves ([contract L479](../contract.md#L479); probed on every database).
- **Through a record with `lockVersion`**: the save matches the key and the version, so a row changed through a record, or deleted, since it was read throws `StaleRecord` (probed on every database), which the adapter turns into `null`.
  Bulk writes neither check nor bump the version ([contract L1513](../contract.md#L1513)), so a guard column an `updateAll` changed meanwhile goes unseen.
  Better Auth's tables have no `lock_version`; `createSchema` would have to add one.
- **In bulk**: `updateAll` with the guard and the key is atomic and exact, and the row is read again by key afterwards, so it can show a later write.
  It skips the Model's validations and callbacks.

There is no record save guarded by other attributes, so a compare-and-set that runs callbacks needs a lock version.

### `consumeOne` and `incrementOne`

The factory's fallbacks ([atomic-fallback.ts](https://github.com/better-auth/better-auth/blob/1e479e3ef6690fac21e8e17b81eef2794c808d60/packages/core/src/db/adapter/atomic-fallback.ts)) read the row with the adapter's `findOne`, then call its `deleteMany` or `updateMany` guarded on the `id` and on every scalar value read (a string, number, boolean, `Date` or `null`; JSON values are skipped), and accept only a count of 0 or 1.
`incrementOne` computes the new counters in code and retries up to 5 times.

- **With `deleteMany` and `updateMany` as `deleteAll` and `updateAll`, both fallbacks are atomic and exact on every database.**
  A guard built from values Arbor read compares equal when bound back, `Date`s included: the probe deleted a row by its key, a `datetime` with milliseconds and a `NULL`, read back and sent again, on every database.
  The exception is a `datetime` written by something else at a finer precision than milliseconds (Postgres's `now()` keeps microseconds), which a `Date` can't hold, so its guard never matches.
- **With `deleteMany` and `updateMany` through records, neither is atomic.**
  A record's destroy or save matches its primary key only, not the guard, and succeeds when the row is gone, so two requests could both consume one token.
  The adapter would then have to supply `consumeOne` and `incrementOne` itself, on bulk writes.
- **Natively, with Arbor alone**: `consumeOne` is the fallback's own two steps (`take()`, then `where({ id, ...guard }).deleteAll()`), since `deleteAll` doesn't return rows.
  `incrementOne` can add atomically with `updateCounters(increment)` ([relation.ts:418](../../packages/arbor/src/relation.ts#L418)), `SET x = COALESCE(x, 0) + n`, but it takes no plain assignments, so `set` needs `updateAll` with a fragment: `` sql`${column("count")} = ${column("count")} + ${1}, ${column("lastRequest")} = ${column("lastRequest").value(now)}` `` (probed: one statement, count 1, on every database).
  That fragment is standard SQL, and `column(…).value(…)` writes the value as the attribute stores it ([contract L1895](../contract.md#L1895)).
  Neither returns the row, so it's read again by key.
- **A locked record's destroy** is an exact `consumeOne` with callbacks: it throws `StaleRecord` when another request deleted the row first (probed).

`incrementColumn` ([attribute-writes.ts:106](../../packages/arbor/src/attribute-writes.ts#L106)) is atomic but takes one attribute, matches the primary key only, and checks no guard, so it can't serve `incrementOne`.

Returning rows from `updateAll` and `deleteAll`, as `insert` already does with `returning`, would make `update`, `consumeOne` and `incrementOne` one statement each.
It isn't needed: the counts suffice.
On MySQL it would mean reading the rows in the write's transaction before a delete, since MySQL has no `RETURNING`.

### Joins

The factory runs a `findOne` or `findMany` per joined model and per row when the adapter returns no joined rows (#729).
Arbor's `includes` preloads only associations the Model declares ([relation.ts:280](../../packages/arbor/src/relation.ts#L280)), and Better Auth's `JoinConfig` names columns (`on.from`, `on.to`), not associations.
The adapter can serve a join alone, with one `where({ [to]: keys })` query per joined Model for all the base rows, as the community adapters that serve joins themselves do (#730).
A one-to-many join's `limit` is per base row, which no portable query in Arbor's API gives; the adapter would slice in code what one query returns, or leave limited joins to the factory.

### Transactions

There is no interactive `transaction(async tx => …)` on any adapter ([contract L2227](../contract.md#L2227); ADR-0017, amended by #359).
`batch((b) => [...])` is atomic, but its callback can't await ([contract L2199](../contract.md#L2199)), and Better Auth's callback reads, hashes and runs hooks between writes (#729).
So the adapter sets `transaction: false`, as Better Auth does on D1.

## Value types on each database

| Better Auth field            | Arbor attribute                     | D1 and SQLite         | Postgres               | MySQL and MariaDB                 | Notes                                                                                                                                                                     |
| ---------------------------- | ----------------------------------- | --------------------- | ---------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `string`                     | `string`                            | `TEXT`                | `TEXT`                 | `VARCHAR(255)` from the generator | MySQL's default collations ignore case in `=` (`text-equality`). Postgres refuses NUL in text (`nul-in-text`).                                                            |
| `number`                     | `integer` (or `real`)               | `INTEGER`             | `BIGINT`               | `BIGINT`                          | Better Auth's `number` doesn't say integer; its own migrator makes integer columns (#729). An `integer` refuses `1.5` with `TypeError`.                                   |
| `number`, `bigint: true`     | `integer`                           | `INTEGER`             | `BIGINT`               | `BIGINT`                          | A cell past `Number.MAX_SAFE_INTEGER` throws on read ([contract L384–386](../contract.md#L384)); `rateLimit.lastRequest`, a millisecond time, fits.                       |
| `boolean`                    | `boolean`                           | `INTEGER` 0/1         | `BOOLEAN`              | `BOOLEAN` (`TINYINT(1)`)          | Read back as a boolean everywhere.                                                                                                                                        |
| `date`                       | `datetime`                          | ISO-8601 `TEXT`       | `TIMESTAMPTZ`          | `DATETIME(6)` from the generator  | Milliseconds kept everywhere (probed), which the suite's `toEqual` needs (#729). A bare MySQL `DATETIME` would drop them. MySQL holds years 1000–9999 (`datetime-range`). |
| `json`                       | `json`, with `supportsJSON: true`   | `TEXT`                | `JSONB` or `JSON`      | `JSON` (`LONGTEXT` on MariaDB)    | Key order may change on Postgres `jsonb` and MySQL `JSON` (`jsonb-text`, `json-key-order`); the value is the same.                                                        |
| `string[]`, `number[]`       | `json`, with `supportsArrays: true` | `TEXT`                | `JSONB` or `JSON`      | `JSON`                            | No array type in Arbor.                                                                                                                                                   |
| a fixed list of strings      | `string`, or an enum                | `TEXT`                | `TEXT` or an enum type | `VARCHAR` or `ENUM`               | An enum refuses a value it doesn't list with `TypeError`.                                                                                                                 |
| `id`, default or forced      | `string`                            | `TEXT`                | `TEXT`                 | `VARCHAR(≥43)`                    | See IDs.                                                                                                                                                                  |
| `id`, `generateId: "uuid"`   | `uuid`                              | `TEXT`                | `UUID`                 | `CHAR(36)`                        | Held lowercase with hyphens, as `crypto.randomUUID()` makes them ([contract L318](../contract.md#L318)).                                                                  |
| `id`, `generateId: "serial"` | `integer`                           | `INTEGER PRIMARY KEY` | identity               | `BIGINT AUTO_INCREMENT`           | The factory turns references into numbers on the way in and strings on the way out (#729).                                                                                |

Postgres's and MySQL's column types are the ones Arbor's generators write ([postgresql/migration.ts](../../packages/arbor/cli/adapters/postgresql/migration.ts), [mysql/migration.ts:32–52](../../packages/arbor/cli/adapters/mysql/migration.ts#L32)); the table assumes the migration for Better Auth's tables chooses them, which is #735's to decide.

## IDs

- **A given key is kept.** An attribute with `generateId: true` makes a key only when none is given ([contract L429](../contract.md#L429)), so Better Auth's IDs, its forced ones included, go in as they are.
- **A `string` key takes Better Auth's IDs; a `uuid` key doesn't.** Better Auth's default IDs are 32 letters and digits, and its derived ones 32 or 43 base64url characters (#729).
  A `uuid` attribute refuses them as assigned values with `TypeError`, and matches nothing with them in a condition ([contract L320](../contract.md#L320)).
- **Arbor's generators make keys Better Auth's IDs don't fit.**
  On Postgres, a key made in code is `UUID` ([postgresql/migration.ts:43](../../packages/arbor/cli/adapters/postgresql/migration.ts#L43)), so a generated Model's key is a `uuid` attribute.
  On MySQL it's `CHAR(36)` ([mysql/migration.ts:48](../../packages/arbor/cli/adapters/mysql/migration.ts#L48)), too short for a 43-character ID, which MySQL refuses as too long, not as a duplicate.
  In the table's default collation it also compares IDs without regard to case, and Better Auth's IDs are case-sensitive.
  On SQLite and D1 it's `TEXT` ([cli/sqlite/migration.ts:39](../../packages/arbor/cli/sqlite/migration.ts#L39)), which fits.
- **Keys Arbor makes.** With Better Auth's `generateId: false` (or the adapter's `disableIdGeneration`), the factory leaves `id` out, and the Model's `generateId` makes it in code, before the write (ADR-0013), so the app's own key function applies.
  Better Auth's forced IDs still arrive with `forceAllowId` and are kept.

## Errors

| Refusal                                 | What Arbor throws                                                                                                                                                                                                                                          |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A duplicate primary key or unique index | `RecordNotUnique` ([errors.ts:122](../../packages/arbor/src/errors.ts#L122)), a `ConstraintViolation` with the driver's error as `cause` ([contract L1528](../contract.md#L1528)), from `create` and `createOrThrow` alike ([L1537](../contract.md#L1537)) |
| An invalid record                       | `create` resolves to an unsaved record with `errors`; `createOrThrow` and `updateOrThrow` throw `RecordInvalid` ([errors.ts:142](../../packages/arbor/src/errors.ts#L142))                                                                                 |
| A callback's `abort(reason)`            | `false` or an unsaved record; the `OrThrow` forms throw `RecordNotSaved` or `RecordNotDestroyed` ([contract L1426–1450](../contract.md#L1426))                                                                                                             |
| A stale locked record                   | `StaleRecord` ([errors.ts:191](../../packages/arbor/src/errors.ts#L191))                                                                                                                                                                                   |
| A value the attribute can't hold        | `TypeError`, naming the Model and attribute                                                                                                                                                                                                                |

Better Auth's `isUniqueViolation` ([errors.ts](https://github.com/better-auth/better-auth/blob/1e479e3ef6690fac21e8e17b81eef2794c808d60/packages/core/src/db/errors.ts)) checks an error's `code`, `errcode`, `errno` and `number` against duplicate-key codes, follows `cause` when there is none, and otherwise reads the message.
`RecordNotUnique` has no code, so it's judged by its cause, which the probe ran through Better Auth's function on every database, for a duplicate primary key and a duplicate unique index:

| Database       | The cause                                                                     | Recognized |
| -------------- | ----------------------------------------------------------------------------- | ---------- |
| D1             | No code; a `cause` of its own, whose message is `UNIQUE constraint failed: …` | Yes        |
| node:sqlite    | `code` `ERR_SQLITE_ERROR`, `errcode` 1555 (primary key) or 2067 (unique)      | Yes        |
| better-sqlite3 | `code` `SQLITE_CONSTRAINT_PRIMARYKEY` or `SQLITE_CONSTRAINT_UNIQUE`           | Yes        |
| Postgres       | `code` `23505`                                                                | Yes        |
| MySQL          | `code` `ER_DUP_ENTRY`, `errno` 1062, its value `[FILTERED]` in the message    | Yes        |

A `uniqueness` validation refuses a duplicate earlier as `RecordInvalid`, which isn't a unique violation to Better Auth.
The contract calls that validation a friendly early check; the database's constraint has the final say ([contract L1540–1541](../contract.md#L1540)).

## A path for tables with no Model

Better Auth writes tables no app has a Model for: every plugin's, and the suite's `testModel`, `oneToOneTable` and renamed tables, with fields added and renamed between tests (#729, #730).
The public API can serve them without SQL of the adapter's own:

- **Build a Model at runtime** with `Model.define({...})` ([model.ts:288](../../packages/arbor/src/model.ts#L288)) from Better Auth's `tables`: each field an attribute of the type in the table above, with `column:` set to Better Auth's column name, since Arbor would otherwise look for `email_verified` where Better Auth's default column is `emailVerified` ([contract L288–289](../contract.md#L288)).
  Set its `table` to the model's `modelName` and its `modelName` to Better Auth's model key; assigning either sets it as declaring it does ([contract L274](../contract.md#L274), [L284](../contract.md#L284)).
  Every conformance test file declares its Models this way.
- **Use it through an explicit Database**, `db.model(Defined)`: a Model with no generated schema has no binding, so outside `withDatabase` it throws `NoDatabase` ([contract L185](../contract.md#L185)).
- **Rename an attribute that clashes with a record method.** An attribute named like a property of `Model.prototype` (`errors`, `changes`, `attributes`, `update`, `reload`, …) is an `InvalidModel` ([verify-model.ts:74](../../packages/arbor/src/verify-model.ts#L74)), so the adapter gives such a field another attribute name and keeps its `column`.
- **Rebuild on each factory call.** The suite changes Better Auth's options between tests and calls the adapter factory again (#730), so Models built from the options follow each change.
- Such a Model declares no validations or callbacks, so its writes behave as bulk writes do, while reads still go through records, the request cache and `onQuery`.

Nothing else is needed from Arbor for these tables at run time.
Creating them is a migration's work, outside the adapter.

## Gaps, and what each needs

| Gap                                                                  | Needs                                                                                                                                       | Notes                                                                                                                                                                                |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `contains`, `starts_with`, `ends_with`, literal and case-sensitive   | A public-API change for an exact form on every database; an `sql` fragment (`LIKE … ESCAPE '!'`) for Better Auth's query-builder's behavior | Exact SQL differs by family, and the adapter can't tell families apart (ADR-0017). Big enough for a ticket of its own, which also decides how it meets ADR-0017's `LIKE` difference. |
| `mode: "insensitive"` on `eq`, `ne`, `in`, `not_in` and the patterns | The same public-API change, or a fragment with `lower()`                                                                                    | The fragment folds ASCII only on SQLite and D1, and its lists bind one value per item. No Better Auth flow sends it; the suite does.                                                 |
| A comparison with `null`; on a `boolean` or `json` attribute         | The adapter alone                                                                                                                           | `none()` for `null`; Better Auth sends neither in its flows.                                                                                                                         |
| `eq` with an array on a `json` attribute                             | The adapter alone                                                                                                                           | Wrap it as a one-item list.                                                                                                                                                          |
| Column name to attribute; listing a Model's attributes               | A small public-API change, only if the adapter maps by column                                                                               | Mapping by field key needs none. `Model.attributeDefinitions` exists but is undocumented and untested.                                                                               |
| `update` as an atomic compare-and-set with callbacks                 | `lockVersion` on the table, or bulk `updateAll` without callbacks                                                                           | No record save takes extra guard conditions.                                                                                                                                         |
| `consumeOne` and `incrementOne`                                      | Nothing, if `deleteMany` and `updateMany` are bulk; else the adapter's own, on bulk writes                                                  | `incrementOne`'s `set` beside its counters needs a fragment, or counters and assignments in one bulk update (a small public-API change).                                             |
| Rows back from `updateAll` and `deleteAll`                           | An optional public-API change                                                                                                               | Would make `update`, `consumeOne` and `incrementOne` one statement each.                                                                                                             |
| A one-to-many join's per-row `limit`                                 | The adapter alone, or the factory                                                                                                           | No portable per-owner limit in the API.                                                                                                                                              |
| Interactive transactions                                             | Not offered on any adapter, by decision                                                                                                     | `transaction: false`.                                                                                                                                                                |
| MySQL equality ignoring case; keys too short or `UUID`               | The migration `createSchema` writes                                                                                                         | A binary collation on Better Auth's text and key columns; `TEXT` keys on Postgres and `VARCHAR(≥43)` on MySQL.                                                                       |

## What this means for the map's tickets

These are consequences of the facts above for [#728](https://github.com/forestfuture/arbor/issues/728)'s tickets, not decisions.

- **Reaching the app's Models ([#732](https://github.com/forestfuture/arbor/issues/732)).** Map by Better Auth's field key to attribute name, turning columns into field keys with `getDefaultFieldName`; that needs no new API and ignores physical names.
  `typeForAttribute` can check up front that a Model has every field Better Auth writes.
  A Model's default scope applies to every read and bulk write the adapter makes unless it starts from `unscoped()`.
  Tables with no Model can be runtime `Model.define` Models through an explicit `db.model()`.
- **Refused writes ([#733](https://github.com/forestfuture/arbor/issues/733)).** Where `updateMany` and `deleteMany` run decides more than callbacks: through records, the factory's `consumeOne` and `incrementOne` lose their atomicity, and the adapter must supply both on bulk writes.
  A `lockVersion` makes record updates and destroys exact compare-and-sets against other record writes and deletes.
  `RecordNotUnique` stays a unique violation to Better Auth on every database; `RecordInvalid`, `RecordNotSaved` and `TypeError` are not `APIError`s, so sign-up answers 422.
- **Transactions ([#734](https://github.com/forestfuture/arbor/issues/734)).** Nothing new: no adapter has an interactive transaction, and a batch can't await.
- **What `npx auth generate` writes ([#735](https://github.com/forestfuture/arbor/issues/735)).** The generators' defaults don't fit Better Auth: Postgres's `UUID` keys refuse its IDs, MySQL's `CHAR(36)` keys are too short for 43 characters, and MySQL's default collation makes `eq` ignore case, which the suite's case tests would see.
  Milliseconds need `DATETIME(3)` or finer on MySQL (the generator's `DATETIME(6)` is fine).
  Better Auth's `onDelete` actions belong in the migration, since bulk deletes skip `dependent:`.
  A `lock_version` column, if #733 wants compare-and-sets through records.
- **Keys and IDs ([#738](https://github.com/forestfuture/arbor/issues/738)).** Better Auth's IDs need `string` attributes over text keys of at least 43 characters, compared exactly; `uuid` attributes suit only `generateId: "uuid"`, and `integer` ones `"serial"`.
  `generateId: false` lets the Model's own `generateId` make keys, while forced IDs are still kept.
- **CI and the suite ([#739](https://github.com/forestfuture/arbor/issues/739)).** Through runtime Models the whole suite can run, since they follow the options; Models the app wrote need tests of their own (#730).
  The suite's operator and case-insensitive tests need the fragments or the new pattern conditions, and on MySQL a case-sensitive collation.
  `runMigrations` has to create tables outside the adapter.
- **Joins ([#740](https://github.com/forestfuture/arbor/issues/740)).** The adapter can serve joins alone with one batched `IN` query per joined Model; `includes` needs declared associations, which Better Auth's `JoinConfig` doesn't name, and per-row limits aren't portable.

## Sources

- Arbor: `packages/arbor/src/` and `packages/arbor/cli/` at `33b03c3`, linked by line above; `docs/contract.md`; `GLOSSARY.md`; ADR-0004, ADR-0006, ADR-0013, ADR-0017, ADR-0020, ADR-0024 and ADR-0026; `tests/conformance/allowed-differences.ts`.
- Better Auth at `1e479e3`: [`packages/core/src/db/errors.ts`](https://github.com/better-auth/better-auth/blob/1e479e3ef6690fac21e8e17b81eef2794c808d60/packages/core/src/db/errors.ts), [`packages/core/src/db/adapter/atomic-fallback.ts`](https://github.com/better-auth/better-auth/blob/1e479e3ef6690fac21e8e17b81eef2794c808d60/packages/core/src/db/adapter/atomic-fallback.ts), [`packages/core/src/db/adapter/factory.ts`](https://github.com/better-auth/better-auth/blob/1e479e3ef6690fac21e8e17b81eef2794c808d60/packages/core/src/db/adapter/factory.ts), [`packages/better-auth/src/db/internal-adapter.ts`](https://github.com/better-auth/better-auth/blob/1e479e3ef6690fac21e8e17b81eef2794c808d60/packages/better-auth/src/db/internal-adapter.ts); the rest through #729's and #730's notes.
- Databases: [SQLite `LIKE`](https://www.sqlite.org/lang_expr.html#like), [SQLite `lower()`](https://www.sqlite.org/lang_corefunc.html#lower), [Postgres pattern matching](https://www.postgresql.org/docs/17/functions-matching.html#FUNCTIONS-LIKE), [MySQL case sensitivity in string searches](https://dev.mysql.com/doc/refman/8.4/en/case-sensitivity.html).
