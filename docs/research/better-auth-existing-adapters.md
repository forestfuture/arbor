# How Better Auth's existing adapters map onto an ORM

Research for the ticket [Research how Better Auth's existing adapters map onto an ORM](https://github.com/forestfuture/arbor/issues/730), on the map [Map: a Better Auth adapter](https://github.com/forestfuture/arbor/issues/728).

Read on 2026-12-03.
Better Auth was read at commit [`f6947bd`](https://github.com/better-auth/better-auth/tree/f6947bd971ba6628e49bec8e54afa7a5bf87761c), and each community adapter at the commit its section gives.
Every fact links the source it came from, in one of three ways:

- Better Auth's own files whose paths name no other library are linked on GitHub, with their lines.
- Better Auth's first-party adapters for other libraries, and every community adapter, are linked through GitHub's API by repository ID and blob SHA (`api.github.com/repositories/<id>/git/blobs/<sha>`), so that this note names no other library.
  The API returns the file base64-encoded, and the line numbers given are the decoded file's.
- Each community adapter is called by its kind and by its entry in Better Auth's community list, [`docs/lib/community-adapters-data.ts`](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/lib/community-adapters-data.ts), which names the project.
  Entry 1 is the list's first; the list has 27.

## The question

How do Better Auth's existing adapters map its operations onto an ORM, and what can an adapter that writes through an application's own Models learn from them?
For each adapter: how the user hands it the application's schema or classes, and how model and field names are mapped; how `where` operators and joins are translated; whether it supports transactions and how; what `createSchema` writes; how it reports a refused write to Better Auth; and how it runs Better Auth's test suite.

## The answer in brief

- **Better Auth's factory does the mapping, and an adapter fills in eight methods, plus two the factory can do for it.**
  `createAdapterFactory` turns Better Auth's model and field keys into physical table and column names, converts values, cleans `where` clauses, describes joins from the schema's references, generates IDs and wraps transactions.
  The adapter gets physical names, the model's key (`modelKey`), and `where` clauses with eleven operators, an `AND`/`OR` connector and a case mode.
- **Few adapters write through classes the application owns.**
  They find those classes in one of three ways.
  Some look them up in their ORM's metadata by table or class name.
  Some take an explicit map keyed by Better Auth's model key.
  Others build a class for each Better Auth table at runtime from Better Auth's schema, and adopt one the application already registered.
  Whether the application's hooks run depends on each method's write path, not on how the class was found.
  The unit-of-work adapters create and update through the entity manager, but use native bulk statements for `updateMany`, `deleteMany` and the atomic writes.
  The decorator-entity adapter inserts with raw SQL, so its entities' listeners never run.
- **Adapters bound to classes the application wrote don't pass Better Auth's test suite whole.**
  The suite changes Better Auth's options from test to test: renamed tables and fields, extra fields, plugin tables.
  It expects `runMigrations(options)` to make the database match each time.
  The adapters that pass all or nearly all of it build their structure at runtime from Better Auth's schema: tables by runtime DDL, or models built on the fly.
  One adapter bound to application classes disables 36 tests.
  Another splits the suite into fixed "profiles", one static schema per option set.
  A third runs the suite only on the tables that have no class, and tests the class path with its own tests.
- **Transactions are an interactive callback, and several adapters run without one.**
  Better Auth runs multi-write operations, such as a user with its account, inside `adapter.transaction(cb)`, and keeps the transaction's adapter in its own async-local storage.
  Better Auth itself sets `transaction: false` for D1, which has no interactive transactions.
  Both adapters for one headless CMS, the hosted backend's component and the entity-repository adapter do the same.
  With `false`, each write lands as it happens, and Better Auth runs the queued after-hooks even when the operation fails.
  Arbor has no interactive transaction on any adapter (ADR-0017), so it is in the same position on every database.
- **`npx auth generate` writes exactly one file, and loads the app's auth config under Node with a stubbed `cloudflare:workers`.**
  `createSchema` returns `{ code, path, overwrite }`, and the CLI writes `code` to one path and ignores `append`.
  Adapters that need more files write them themselves, inside `createSchema`, or ship a CLI of their own.
  Their generators are imported lazily, so Node-only code stays out of the runtime bundle.
  `npx auth migrate` works only with Better Auth's built-in query-builder adapter.
- **A refused write reaches Better Auth as a thrown error, and its kind matters.**
  An `APIError` thrown during sign-up keeps its status.
  Any other error from creating the user becomes a 422 `FAILED_TO_CREATE_USER`.
  A unique violation must stay recognisable to Better Auth's `isUniqueViolation`, which reads driver codes and follows `cause`.
  Better Auth relies on that for its first-writer-wins rows: verification values and client assertions inserted with an ID it derives.
  An adapter that wraps the driver's error without `cause` leaves only the message's wording to go on.
- **Joins are optional and mostly served as one query per joined model.**
  Unless the app turns on `advanced.database.joins` and the adapter returns the joined rows, Better Auth runs its own separate queries for them.
  The class-based community adapters that serve joins themselves run one query per joined model, batched with `IN`, or one per row.
  They build those queries from Better Auth's join description, not from relations the application declared.

## How Better Auth's adapter interface works

### The factory and its methods

An adapter is a [`DBAdapter`](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/index.ts): `create`, `findOne`, `findMany`, `count`, `update`, `updateMany`, `delete`, `deleteMany`, `consumeOne`, `incrementOne`, `transaction`, an optional `createSchema`, and `options`.
Every adapter read here but one builds it with [`createAdapterFactory`](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/factory.ts), which wraps a smaller `CustomAdapter` the adapter writes, where `consumeOne`, `incrementOne` and `createSchema` are optional ([index.ts, lines 548–640](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/index.ts#L548-L640)).
The exception, the first headless CMS adapter (entry 5), implements `DBAdapter` directly with transforms of its own.
Better Auth's [guide to writing one](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/content/docs/guides/create-a-db-adapter.mdx) gives each method's contract.
The app passes the adapter as a function of Better Auth's options, `database: someAdapter(client, config)`, and Better Auth calls it with its options ([`adapter-base.ts`](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/better-auth/src/db/adapter-base.ts)).

The factory's config declares what the database can store natively: `supportsNumericIds`, `supportsUUIDs`, `supportsJSON`, `supportsDates`, `supportsBooleans` and `supportsArrays`.
It also takes `usePlural`, `transaction`, `disableIdGeneration`, `customIdGenerator`, and key and value transforms (`mapKeysTransformInput`, `customTransformInput` and their output twins).
On the way in, `transformInput` applies defaults and `onUpdate`, the schema's own transforms, and the JSON, array, date and boolean conversions the database lacks ([factory.ts, lines 197–307](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/factory.ts#L197-L307)).
On the way out, `transformOutput` parses them back and returns every `id`, and every foreign key to an `id`, as a string ([lines 309–486](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/factory.ts#L309-L486)).
`update` with an empty `where` returns `null` without calling the adapter, and `updateMany` must return a finite count ([lines 968–1100](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/factory.ts#L968-L1100)).

### Names

Better Auth's schema keys are singular and camelCase: `user`, `session`, `account`, `verification`, and plugin tables such as the two-factor plugin's [`twoFactor`](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/better-auth/src/plugins/two-factor/schema.ts#L14).
Fields are camelCase too (`emailVerified`, `userId`).
The app renames a table with `modelName` and a column with `fields` ([database.mdx, lines 564–615](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/content/docs/concepts/database.mdx#L564-L615)).
`usePlural` appends an `s` and nothing more ([get-model-name.ts, lines 28–34](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/get-model-name.ts#L28-L34)), so `twoFactor` becomes `twoFactors`.
The factory hands the adapter the physical table and column names, after `modelName`, `fields` and `usePlural`, and also `modelKey`, Better Auth's own key for the model.
`getDefaultModelName` and `getDefaultFieldName` map physical names back to Better Auth's keys ([get-default-model-name.ts](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/get-default-model-name.ts), [get-default-field-name.ts](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/get-default-field-name.ts)).

### IDs

`advanced.database.generateId` is unset (Better Auth makes a random string), `"uuid"`, `"serial"` (the database makes an integer), a function, or `false` ([get-id-field.ts](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/get-id-field.ts)).
The factory drops an `id` given to `create` unless the caller passes `forceAllowId` ([factory.ts, lines 877–924](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/factory.ts#L877-L924)).
When `generateId` is unset or `"uuid"`, Better Auth derives some IDs itself, so that the primary key keeps one row per value.
A verification value's ID is derived from its identifier, and a second insert of it must fail as a unique violation ([verification.ts, lines 16–56](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/better-auth/src/db/verification.ts#L16-L56)).
The same holds for its verification reservations ([internal-adapter.ts, lines 1704–1712](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/better-auth/src/db/internal-adapter.ts#L1704-L1712)) and for the OAuth provider's client assertions.
With a custom generator or `"serial"`, it derives none ([verification.ts, line 50](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/better-auth/src/db/verification.ts#L50)).
The hosted backend's component (entry 1), whose database assigns every document's ID, shows what this costs: it keys verification reservations by identifier instead, and refuses client assertions outright ([adapter.ts, lines 335–378](https://api.github.com/repositories/958897561/git/blobs/9e4b52c9c1bc6602a11453d09fccfded352674a2)).

### Where clauses

A `where` is a list of `{ field, value, operator, connector, mode }`.
The operators are `eq`, `ne`, `lt`, `lte`, `gt`, `gte`, `in`, `not_in`, `contains`, `starts_with` and `ends_with`.
The value is a string, number, boolean, array of strings or numbers, `Date` or `null`; `connector` is `AND` or `OR`; `mode` is `sensitive` or `insensitive` ([index.ts](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/index.ts)).
The factory fills in the defaults and maps each field to its column ([factory.ts, lines 488–629](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/factory.ts#L488-L629)).
Every adapter read here translates the list clause by clause into its target's query API, treats `eq` and `ne` with `null` as null checks, and groups the `AND` clauses and the `OR` clauses.
Some community adapters fall short of the full set.
The entity-repository adapter refuses more than one clause in `update` and `delete` ([entry 9](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/lib/community-adapters-data.ts#L102-L112); [the adapter, lines 179–239](https://api.github.com/repositories/997737457/git/blobs/419cfbacf7f97b9a7d0c4fee53532a10630f7ceb)).
The first unit-of-work adapter ignores `mode` (entry 16).

### Joins

Since Better Auth 1.4 the app can turn on `advanced.database.joins` ([database.mdx, lines 1024–1057](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/content/docs/concepts/database.mdx#L1024-L1057)).
The factory then turns a `join` option into a `JoinConfig` from the schema's `references`: for each joined model, `on.from` and `on.to`, a `limit` (100 by default), and a `relation`, one-to-one when the key is unique or the joined table's `id`, one-to-many otherwise ([factory.ts, lines 631–745](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/factory.ts#L631-L745)).
It throws when a pair of models has no foreign key between them, or more than one.
Without the option it never passes joins to the adapter ([lines 1143–1146](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/factory.ts#L1143-L1146)).
With it, the factory uses the joined rows the adapter returns under the joined model's name, and otherwise runs the joined queries itself, one `findOne` or `findMany` per joined model ([lines 433–445](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/factory.ts#L433-L445), [749–832](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/factory.ts#L749-L832)).
So an adapter may serve joins natively or leave them to Better Auth.

### Transactions

Better Auth keeps the current transaction's adapter in its own async-local storage ([transaction.ts](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/context/transaction.ts)).
`runWithTransaction` calls `adapter.transaction(async (trx) => …)`, runs the operation inside it with `trx` as the current adapter, and joins a transaction already open ([lines 119–172](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/context/transaction.ts#L119-L172)).
It is interactive: the operation awaits reads and decides what to write.
Sign-up, account linking, user updates, the admin, organization and SSO plugins, and others use it.
One example is `createOAuthUser`, which creates a user and its account ([internal-adapter.ts, lines 347–380](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/better-auth/src/db/internal-adapter.ts#L347-L380)).
The callback may run more than once, since an adapter may retry after a transient abort, and only the committing attempt's after-hooks run ([transaction.ts, line 161](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/context/transaction.ts#L161)).

The `transaction` config is `false` or a function.
With `false`, the factory's `transaction` runs the callback on the adapter itself ([factory.ts, lines 46–60 and 859–872](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/factory.ts#L859-L872)).
Then each write is applied as it happens and nothing rolls back, so the after-hooks queued for those writes run even when the operation throws ([transaction.ts, lines 124–127 and 219–226](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/context/transaction.ts#L219-L226)).
Better Auth's guide says such an adapter's error handling and rollback "will not be as robust" ([create-a-db-adapter.mdx, lines 521–530](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/content/docs/guides/create-a-db-adapter.mdx#L521-L530)).
Better Auth chooses it itself for a D1 binding passed straight to `database`, with the comment "D1 has no interactive transactions; only its batch() API" ([query-builder dialect detection, lines 184–195](https://api.github.com/repositories/803014189/git/blobs/ce88b9f021df84241f711164c25fc3a6777bcb84)).

Every first-party adapter with a transaction builds it the same way: open the library's transaction, build a second factory around the transaction's client with `transaction: false`, and hand that adapter to the callback.
The schema-first ORM adapter does it at [lines 1256–1269](https://api.github.com/repositories/803014189/git/blobs/7f4d439480d5b4ec9f2e453b07b589370a77f6b3), and the generated-client ORM adapter at [lines 896–909](https://api.github.com/repositories/803014189/git/blobs/7a4d5378223bf85671438a9652eaf62e57c8e2f1).
The query-builder adapter does it at [lines 1080–1090](https://api.github.com/repositories/803014189/git/blobs/49336a93abde7ff6560e4ddf3d93dd8e1a043703), and the MongoDB adapter, with a session's `withTransaction`, at [lines 1059–1082](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/mongo-adapter/src/mongodb-adapter.ts#L1059-L1082).
The first two default to no transaction.
On MongoDB a before-hook can run more than once for one operation, because the driver retries the transaction ([database.mdx, line 885](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/content/docs/concepts/database.mdx#L885)).

### Single-row atomic writes

`consumeOne` deletes one row matching `where` and returns it, or `null`: single-use tokens and codes.
`incrementOne` adds to counters on one matching row and returns it: rate limits, quotas.
An adapter may implement them natively.
Otherwise the factory falls back to reading a snapshot, then a `deleteMany` or `updateMany` guarded by the snapshot's values, which must report exactly 0 or 1 affected rows; `incrementOne` tries up to five times ([atomic-fallback.ts, lines 5 and 52–155](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/atomic-fallback.ts#L52-L155), [factory.ts, lines 1380–1420](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/factory.ts#L1380-L1420)).

### Refused writes

Better Auth's own database hooks refuse a write in two ways.
A `before` hook that returns `false` makes the write resolve to `null` ([with-hooks.ts, lines 43–58](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/better-auth/src/db/with-hooks.ts#L43-L58)).
A hook that throws Better Auth's `APIError` refuses it with a status and message ([database.mdx, lines 950–978](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/content/docs/concepts/database.mdx#L950-L978)).
Sign-up rethrows an `APIError` from creating the user as it is.
It logs any other error and answers 422 `FAILED_TO_CREATE_USER`, and a `null` user is refused too ([sign-up.ts, lines 347–388](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/better-auth/src/api/routes/sign-up.ts#L347-L388)).
So an adapter's error reaches Better Auth unchanged, and only an `APIError` reaches the client with its own status.

[`isUniqueViolation`](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/errors.ts) recognises a unique violation by its driver code: `23505`, `1062`, `ER_DUP_ENTRY`, `SQLITE_CONSTRAINT_UNIQUE`, `2067`, `11000` and others, or node:sqlite's `errcode`.
An error with a `cause` is judged by its cause, recursively.
Only an error with no code at all is judged by its message, `/unique(?: key)? constraint|duplicate (?:entry|key)|e11000/i`.
Better Auth catches it in `createOrFindVerification` to return the row a concurrent request stored first ([verification.ts, lines 25–41](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/better-auth/src/db/verification.ts#L25-L41)), and in the device-authorization and OAuth-provider plugins.

### `createSchema` and `npx auth generate`

`createSchema(options, file)` returns `{ code, path, append?, overwrite? }` ([index.ts](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/index.ts)), from the tables Better Auth's options need; the factory hands it those tables, minus `session` when sessions live only in secondary storage ([factory.ts, lines 1600–1614](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/core/src/db/adapter/factory.ts#L1600-L1614)).
The CLI's `generate` loads the app's auth config under Node with a TypeScript loader ([get-config.ts](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/cli/src/utils/get-config.ts)).
There `cloudflare:workers` is a stub whose `env` is a proxy that absorbs any access, so `env.DB` is no database ([cloudflare-virtual-modules.ts, lines 1–86](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/cli/src/utils/cloudflare-virtual-modules.ts#L1-L86)).
It calls the adapter's `createSchema` if it has one, else a built-in generator for one of the three first-party SQL adapters, else fails with "please request the maintainer to implement the "createSchema" method" ([generators/index.ts, lines 14–43](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/cli/src/generators/index.ts#L14-L43)).
It keeps only `code`, `path` and `overwrite` from the result.
Empty `code` prints "Your schema is already up to date."; `overwrite` writes `code` over the adapter's path after a prompt; otherwise it writes `code` to `--output` or the adapter's path ([commands/generate.ts, lines 228–368](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/cli/src/commands/generate.ts#L228-L368)).
So `append` is never honoured, and an adapter gets one file.
When `--output` names a directory, the file the adapter is handed is `auth-schema.ts` in it, except for the first-party SQL adapters ([lines 82–90](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/cli/src/commands/generate.ts#L82-L90)).
`npx auth migrate` runs only with Better Auth's built-in query-builder adapter, and tells everyone else to use their own migrations ([commands/migrate.ts, lines 50–95](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/cli/src/commands/migrate.ts#L50-L95)).

### The test suite

Adapters are tested with `@better-auth/test-utils/adapter`; the old `runAdapterTest` was removed in 1.5 ([create-a-db-adapter.mdx, lines 422–464](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/content/docs/guides/create-a-db-adapter.mdx#L422-L464)).
`testAdapter` takes `adapter(options)`, `runMigrations(options)`, `overrideBetterAuthOptions`, `additionalCleanups`, `customIdGenerator`, `transformIdOutput`, `prefixTests`, `onFinish` and the suites to run ([test-adapter.ts, lines 18–90](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/test-utils/src/adapter/test-adapter.ts#L18-L90)).
The suites are the normal suite, transactions, auth flow, numeric IDs, UUIDs, joins and case-insensitive matching ([suites/index.ts](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/test-utils/src/adapter/suites/index.ts)), and each takes `disableTests`.
The transaction suite skips its rollback test when the adapter's `transaction` is `false` ([transactions.ts, lines 12–16](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/test-utils/src/adapter/suites/transactions.ts#L12-L16)).
The normal suite changes Better Auth's options inside its tests: `fields: { email: "email_address" }`, `modelName: "user_custom"`, a plugin table `one_to_one_table` with a field renamed `one_to_one`, and a `user_table` ([basic.ts, lines 395, 414, 775–823 and 2580](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/test-utils/src/adapter/suites/basic.ts#L395-L414)).
On such a change it calls `runMigrations` again with the new options ([create-test-suite.ts, lines 386–443](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/test-utils/src/adapter/create-test-suite.ts#L386-L443)).
Better Auth's own end-to-end tests migrate by regenerating: they recreate the SQLite file, or regenerate the schema file with the CLI's generator and push or import it ([e2e/adapter/test/adapter-factory/index.ts](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/e2e/adapter/test/adapter-factory/index.ts)).
Two community adapters record quirks of the harness.
One notes that it calls the adapter factory again mid-test, and disables a rollback test it could not pass through the harness ([entry 21](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/lib/community-adapters-data.ts#L234-L244): [adapter.test.ts, lines 41–55](https://api.github.com/repositories/1329512317/git/blobs/97d0553e60410ef98cfa74cf995e507021e0aa0b)).
The other notes that it sets `adapter.transaction` to `undefined` between operations, and guards the property against that ([entry 13](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/lib/community-adapters-data.ts#L146-L156): [adapter.ts, lines 564–585](https://api.github.com/repositories/1131600824/git/blobs/d65bedfc2eb0cafdff6238c7bf8be9186a664975)).

## The adapters, by kind

| Adapter                                                      | Schema or classes from                                          | Writes through                                         | Joins                              | Transaction                                      | `createSchema` writes                                            | Better Auth's suite                                     |
| ------------------------------------------------------------ | --------------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------- | ------------------------------------------------------- |
| First-party schema-first ORM                                 | the app's generated table objects, by physical name             | the library's query builder                            | its relational query API           | opt-in, the library's                            | (the CLI's built-in generator) one TypeScript schema file        | Better Auth's own                                       |
| First-party generated-client ORM                             | the app's generated client, by physical model name              | the client's model delegates                           | relation selects                   | opt-in, the client's                             | (built-in) Better Auth's models merged into the schema file      | Better Auth's own                                       |
| First-party query builder                                    | none: table names alone                                         | SQL it builds                                          | SQL `LEFT JOIN`                    | opt-in; off on D1                                | (built-in) one SQL migration; `npx auth migrate` runs it         | Better Auth's own                                       |
| First-party MongoDB                                          | none: collection names alone                                    | the driver                                             | `$lookup`                          | on with a client                                 | none; indexes made at startup                                    | Better Auth's own                                       |
| Decorator-based entity ORM (entry 7)                         | the app's data source; entities found by table name             | raw SQL `INSERT`, not the entities                     | the ORM's find options             | the ORM's, query runner in async-local storage   | entity classes and migrations it writes itself, plus a changelog | most of it, with runtime DDL                            |
| Unit-of-work entity ORM, three adapters (entries 15, 16, 23) | the app's ORM; entities found by table or class name            | the entity manager: create or load, assign, flush      | none, or batched `IN` (entry 23)   | none (16); the ORM's (15, 23)                    | none (15, 16); one entity file, or many by its own CLI (23)      | normal suite with fixture entities and 36 disabled (16) |
| Entity-repository framework (entry 9)                        | an explicit map of the app's entity classes                     | the framework's repositories                           | none                               | none                                             | one file of entity classes                                       | the removed `runAdapterTest`                            |
| MongoDB object-document mapper (entry 21)                    | models built from Better Auth's schema, adopting the app's      | the mapper's models                                    | `populate`                         | the mapper's session, off on a standalone server | one file of schema definitions, to copy                          | normal, auth-flow, case and transaction suites          |
| Schema-validated MongoDB model layer (entry 27)              | an explicit map of the app's models, by Better Auth's model key | the app's models; the driver for unmapped tables       | one query per joined table         | the driver's session                             | none                                                             | all suites, on unmapped tables only                     |
| Headless CMS collections, two adapters (entries 5, 6)        | collections the CMS plugin builds from Better Auth's schema     | the CMS's server-side API, so its collection hooks run | the CMS's own relationship loading | none                                             | none; a separate function writes collection configs (5)          | its own tests                                           |
| Headless CMS document service (entry 13)                     | content types it generates under fixed IDs                      | the CMS's document service, with its lifecycles        | one query per joined row           | the CMS's, found through its async-local storage | content types written by the CMS's own builder; returns `true`   | five suites, serial IDs, no normal suite                |
| Schema-language ORM with access policies (entry 12)          | the app's client                                                | the client's model delegates                           | none                               | the client's                                     | Better Auth's models merged into the app's schema file           | its own tests                                           |
| Hosted backend component (entry 1)                           | the component's fixed schema                                    | the backend's mutations, with per-model triggers       | one query per joined model         | none                                             | the component's schema file                                      | fixed profiles, with many tests disabled                |
| Typed raw-SQL library (entry 25)                             | the app's SQL client                                            | SQL it builds                                          | SQL joins                          | opt-in                                           | none                                                             | not checked                                             |

### First-party adapters

**The schema-first ORM adapter** ([source](https://api.github.com/repositories/803014189/git/blobs/7f4d439480d5b4ec9f2e453b07b589370a77f6b3)) takes the app's database object and `{ provider, schema, usePlural, camelCase, transaction }`.
It looks each table up in the given schema, or the database object's own, by physical name (line 216).
When a field Better Auth writes is missing from the table, it throws an error naming the field and the model and telling the user to update the schema or run `npx auth@latest generate` again (line 725).
On MySQL, which has no `RETURNING`, it reads the row back by its ID, its insert ID or a unique column.
It normalises each driver's affected-row count, D1's `meta.changes` among them (lines 65–122).
Joins use the library's relational queries when the app declared relations; otherwise it logs an error asking for them and falls back to a plain query (lines 733–960).
`consumeOne` and `incrementOne` are native, with `SELECT … FOR UPDATE` on MySQL (lines 1086–1216).
It has no `createSchema`: the CLI's built-in generator ([source](https://api.github.com/repositories/803014189/git/blobs/7cd4229ef7f14ca8c4eb3cdd5977dc2d85b40e95)) writes one TypeScript file of tables and relations.
Its newer entry has a `createSchema` of its own, which imports its Node-only generator lazily ([relations entry, lines 1147–1159](https://api.github.com/repositories/803014189/git/blobs/89f6e1ba084c19d8e3cda4b2d0f188a6602a4f03)).

**The generated-client ORM adapter** ([source](https://api.github.com/repositories/803014189/git/blobs/7a4d5378223bf85671438a9652eaf62e57c8e2f1)) takes the app's client and `{ provider, usePlural, transaction }`, and calls `client[model]` for each physical model name (lines 454–622).
It passes `mode: "insensitive"` only where the database supports it, and turns the client's "record not found" error into `null` or a no-op (lines 61–69 and 640).
The CLI's built-in generator merges Better Auth's models into the app's schema file ([source](https://api.github.com/repositories/803014189/git/blobs/5f4cc3a89752753859f3c67ee327291b4956896a)), and `migrate` points the user to the library's own.

**The query-builder adapter** ([source](https://api.github.com/repositories/803014189/git/blobs/49336a93abde7ff6560e4ddf3d93dd8e1a043703)) is also what Better Auth uses when `database` is a raw connection or a D1 binding.
It writes native `LEFT JOIN`s with aliased columns (lines 130 and 658–770), and declares booleans and dates unsupported on SQLite (lines 1063–1070).
Its generator writes one timestamped SQL migration from a diff against the live database ([source](https://api.github.com/repositories/803014189/git/blobs/fd76bf7965ec76b1fe0b62601bd07d029eaf9200)), which `npx auth migrate` can apply.

**The MongoDB adapter** ([source](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/packages/mongo-adapter/src/mongodb-adapter.ts)) maps `id` to `_id` with the factory's key maps and converts IDs to ObjectIds, so `supportsNumericIds` is `false` (lines 1047–1059).
It serves joins with `$lookup`, unwinding one-to-one relations (lines 735–887).
It has no `createSchema` and ensures its indexes when it starts (lines 282–418).

### Community adapters that write through classes

**The decorator-based entity ORM adapter** ([entry 7](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/lib/community-adapters-data.ts#L80-L90); read at `a5fb575`; [source](https://api.github.com/repositories/955713557/git/blobs/0fa640024bd2599f736d96c90ed7bfd0a7af8a9a)) takes the app's data source with options for output directories, column types, soft-deleted entities, `enableSchemaSync` and `disableTransactions`.
It finds an entity by table name, and fails on an ambiguous one (lines 29–71).
Yet `create` inserts with raw SQL through the query runner (lines 1296–1308), turning SQLite's foreign keys off around the insert, and reads the row back.
With `enableSchemaSync` it creates missing tables and columns at runtime (lines 1264–1274).
So the app's entities shape the tables, but their listeners don't run on Better Auth's writes.
Every method wraps errors as `BetterAuthError("Failed to create <model>: <message>")`, with no `cause` (lines 1549–1560).
Its transaction is the ORM's, with the transaction's query runner kept in async-local storage, and the same adapter handed to the callback (lines 806–843).
`createSchema` writes entity classes and migrations itself, comparing against the live database, and returns a changelog as the one file the CLI writes (lines 1839–1891).
It runs the normal, case-insensitive, transaction, auth-flow and UUID suites on in-memory SQLite, with three tests disabled ([index.test.ts](https://api.github.com/repositories/955713557/git/blobs/8d08776c9baffb3601c324047caa6d4816ef96ff)).
`runMigrations` only initialises the data source, since the adapter creates the tables as it goes.

**Three adapters for one unit-of-work entity ORM** write through the ORM's entity manager.
The first ([entry 16](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/lib/community-adapters-data.ts#L179-L189); read at `fd75f09`; [source](https://api.github.com/repositories/903062257/git/blobs/2e5e71580137583ee19f6e965af829eb406846f9)) takes the ORM and finds an entity class through the ORM's naming strategy and metadata registry ([adapterUtils.ts](https://api.github.com/repositories/903062257/git/blobs/8dfc251edd77cef104c451241b6ffc1a7cb37745)).
It creates and flushes an entity (lines 65–70), and updates by loading, assigning and flushing (148–150); `updateMany` and `deleteMany` are native bulk statements (158 and 186).
It has no transaction, no joins and no `createSchema`.
It runs only the normal suite, against fixture entity classes written for the suite's tables, with `runMigrations` refreshing the database from those fixed classes ([better-auth.test.ts, lines 1–76](https://api.github.com/repositories/903062257/git/blobs/5f56cf552d60d792bf844cb9aff22a97f85e43c5)).
It disables 36 tests: every join, JSON, and nullable foreign keys.
It overrides Better Auth's options to match its fixtures, renaming `email` to `email_address` and `session` to `sessions`.
The second ([entry 15](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/lib/community-adapters-data.ts#L168-L178); read at `e2489d5`; [source](https://api.github.com/repositories/1216419064/git/blobs/205ba3f4280587b9ce10bb97a67d7a1c2863d214)) matches the entity whose table name equals the model name ([utils.ts, lines 7–9](https://api.github.com/repositories/1216419064/git/blobs/475811b7ea33b589694fe835effbd63a7dd93c8d)), with the ORM's transaction (lines 130–140).
The third ([entry 23](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/lib/community-adapters-data.ts#L256-L266); read at `478326e`; [source](https://api.github.com/repositories/1349825972/git/blobs/64504fa90b75c304f5b22cc5c5427879d185c1b0)) takes the ORM, an entity manager or a getter for a request-scoped one.
It matches an entity by table or class name, ignoring case, and fails listing the registered entities ([utils.ts, lines 43–62](https://api.github.com/repositories/1349825972/git/blobs/b86eb2b645e6be3e155f16b4b029aaada28aaa60)).
It creates, persists, flushes and refreshes (lines 42–45).
It serves joins itself, not through the entities' relations: one `WHERE to IN (…)` query per joined model, or one per row for a one-to-many join with a limit ([joins.ts, lines 18–76](https://api.github.com/repositories/1349825972/git/blobs/51533102c2114243d038fc16da08e1b4c1d4f8e3)).
`consumeOne` and `incrementOne` load the row inside a transaction, then delete or update it with a native statement guarded by `where` and the primary key, and accept only one affected row (lines 157–258).
Its transaction is on by default and builds a second factory around the transaction's entity manager (lines 277–295).
`createSchema` returns one file of entity classes (lines 120–133).
Because the CLI writes one file, it ships a CLI of its own that writes one file per entity and an index ([cli/index.ts](https://api.github.com/repositories/1349825972/git/blobs/8585bc94072d16208fc57b458043beee0a8dc977), [README](https://api.github.com/repositories/1349825972/git/blobs/71bf5eba8b0ceff4b304cfccdb4c9a1e752ae1d8)).
It leaves schema changes to the ORM's migrations, and tests with its own tests.

**The entity-repository framework adapter** ([entry 9](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/lib/community-adapters-data.ts#L102-L112); read at `74865d2`; [source](https://api.github.com/repositories/997737457/git/blobs/419cfbacf7f97b9a7d0c4fee53532a10630f7ceb)) takes `authEntities`, a map of the app's entity classes, and keys their repositories by the framework's entity key (lines 15–62).
It inserts and updates through the repositories (lines 103 and 203).
Its README says to pass `{}` on the first generation, before the classes exist ([README, line 98](https://api.github.com/repositories/997737457/git/blobs/e3306b0719caffd2b1b71e4b7cefc4a5340aadd3)).
`createSchema` writes one file of entity classes, overwriting it (lines 83–97).
It has no transaction and no joins, and tests with the removed `runAdapterTest` ([its test](https://api.github.com/repositories/997737457/git/blobs/078d370f274752b5348e13cf07bcfd5b49f0f2ed)).

**The MongoDB object-document mapper adapter** ([entry 21](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/lib/community-adapters-data.ts#L234-L244); read at `0a1f394`; [source](https://api.github.com/repositories/1329512317/git/blobs/9c928e26150cae201849c28ff1451c38dd403b5b)) takes the app's connection and `{ usePlural, schemas, adoptExistingModels, transactions }`.
When Better Auth calls it with its options, it builds a model for every Better Auth table from Better Auth's schema (lines 114–119).
A model the app already registered under that name is adopted, its schema merged with Better Auth's ([register-models.ts, lines 54–101](https://api.github.com/repositories/1329512317/git/blobs/7e855a6824366767b25d15f3ab8753be0aa8f6d3)).
A model is rebuilt when the fields change, and its indexes synced.
It writes through those models, and serves joins with the mapper's `populate`.
Its transaction is a session's `withTransaction`, run without one on a standalone server (lines 76–111).
`createSchema` writes one file of schema definitions, for an app that wants to own them ([create-schema.ts](https://api.github.com/repositories/1329512317/git/blobs/82d8f197ed14ae049a6dce22a535739b002c33d6)).
It passes the normal suite (arrays and JSON disabled), auth flow, case-insensitive matching and transactions (one test disabled), with a `runMigrations` that does nothing, since it builds models lazily ([adapter.test.ts, lines 21–55](https://api.github.com/repositories/1329512317/git/blobs/97d0553e60410ef98cfa74cf995e507021e0aa0b)).

**The schema-validated MongoDB model layer's adapter** ([entry 27](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/lib/community-adapters-data.ts#L300-L310); read at `88c5429`) is the closest in purpose to Arbor's ([guide](https://api.github.com/repositories/1413196207/git/blobs/fadee45c8db9e938a5ba158afa81f6eb2b346ae2)).
It takes `models`, the app's models keyed by Better Auth's table key (`user`, `organization`), and sends those tables' reads and writes through the models, so their plugins apply, soft delete among them.
The other tables go through the driver's collections, as the first-party MongoDB adapter does (guide, lines 80–88).
When a model lacks a field Better Auth writes, or names a table Better Auth doesn't have, the first operation throws an error naming the table and the fields ([check-models.ts](https://api.github.com/repositories/1413196207/git/blobs/e5b3374cf6a156a7f74a260d8830f7b14eeabc02)).
Its guide adds three rules (lines 92–137).
A field Better Auth doesn't know must be optional or defaulted, or every sign-up fails.
A model of a Better Auth table leaves the layer's own timestamps off, since Better Auth writes `createdAt` and `updatedAt`.
A helper builds Better Auth's `additionalFields` from a model's schema, so a field is declared once.
Its transaction is the driver's session, which it exposes to the app's database hooks, since a hook's own writes otherwise commit apart (lines 155–208).
It serves joins with one query per joined table through the model or collection, so the model's plugins apply to joined records too (lines 210–214).
Its list of common mistakes includes "a plugin that asks for context: Better Auth's calls carry no `context`, so the writes of a model with such a plugin fail" (lines 216–225).
It runs all of Better Auth's suites, but only on tables without a model, "their tests change the options as they run, which the schema of a model would not take", and tests the model path with its own tests ([better-auth-suite.test.ts, lines 17–72](https://api.github.com/repositories/1413196207/git/blobs/33c07e5e49b7cc80f41a934c76969827c68bb098)).

**Two adapters for one headless CMS** write through the CMS's server-side API, so the CMS's collection hooks run on Better Auth's writes.
Both build the CMS's collections from Better Auth's schema in their CMS plugin, and the second also adds Better Auth's fields to collections the app already has.
The first ([entry 5](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/lib/community-adapters-data.ts#L58-L68); read at `cd8439b`; [source](https://api.github.com/repositories/944322391/git/blobs/e249fbcec592d1c4ad4d0db5ae5f0a36d129e41c)) creates with the CMS's `create`, at depth 0, with a context flag marking the write as Better Auth's, and rethrows errors as they are (lines 347–404).
Its `transaction` runs the callback on itself, so there is none (lines 332–346).
It has no `createSchema`; a separate function writes the collection configs to one file, merged with an existing one ([generate-schema/index.ts](https://api.github.com/repositories/944322391/git/blobs/073e2ec34149afeffe6539ff97807851a2abd572)).
It tests with its own copy of Better Auth's old adapter tests ([base-collections-tests.ts](https://api.github.com/repositories/944322391/git/blobs/b3d1d5b2b70b9d7e97f14fc24713f2812ca4e84a)).
The second ([entry 6](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/lib/community-adapters-data.ts#L69-L79); read at `28d84f6`; [source](https://api.github.com/repositories/1127884946/git/blobs/e0d5274edbfbaa3bd69c83560dfba36b7287c903)) declares `transaction: false` (lines 296–298) and passes the CMS's access override on every call, since Better Auth does its own authorisation (line 559).
It lets the app add hooks to the collections it generates ([collections.ts, lines 143–165](https://api.github.com/repositories/1127884946/git/blobs/936f2a98432fdc2eda316c19b20d94912b52791e)).
Its `atomicWrites` option chooses how `consumeOne` and `incrementOne` meet the hooks on Postgres (lines 111–119).
By default it sends one SQL statement, but only for a collection with no hooks, trash or versions, and otherwise falls back to the CMS's API.
`always` sends the statement even past hooks; `never` always uses the API ([atomic-postgres.ts](https://api.github.com/repositories/1127884946/git/blobs/2d1831f48cb8bf032fd55d57cf07ec2ec8ddf1de)).

**The headless CMS document-service plugin** ([entry 13](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/lib/community-adapters-data.ts#L146-L156); read at `34b838a`; [source](https://api.github.com/repositories/1131600824/git/blobs/d65bedfc2eb0cafdff6238c7bf8be9186a664975)) writes through the CMS's document service, so its lifecycles run (lines 199–210).
It names each content type by Better Auth's model key, through `getDefaultModelName`, so `modelName` and `usePlural` don't move it (lines 84–93).
It requires `generateId: "serial"`, because cascading deletes rely on the CMS's integer keys (lines 70–82).
Its transaction is the CMS's, which the document service joins through the CMS's own async-local storage, so the same adapter goes to the callback (lines 39–64).
`consumeOne` and `incrementOne` lock the matching row with `SELECT … FOR UPDATE` in a transaction, then delete or update it through the document service (lines 166–193 and 349–406).
`createSchema` boots the CMS, writes the content types with the CMS's own schema builder, and returns `true` so that the CLI writes nothing (lines 521–554).
Its test regenerates the content types from each option set in `runMigrations`, drops and recreates the tables, and restarts the CMS ([adapter.test.ts, lines 1–123](https://api.github.com/repositories/1131600824/git/blobs/d38c6a56470380fa3497c4d0b23d77d519a83577)).
It runs the auth-flow, numeric-ID, joins, case-insensitive and transaction suites with `generateId: "serial"`, plus an atomic-write suite of its own.
It leaves out the normal and UUID suites, which need string IDs (lines 124–153).

**The schema-language ORM with access policies** ([entry 12](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/lib/community-adapters-data.ts#L135-L145); read at `50368d2`; [source](https://api.github.com/repositories/539768967/git/blobs/85de1700e17d6abd46d84c30ca3258ae5def1d37)) takes the app's client and writes through its model delegates, so whatever the app has set up on that client applies to Better Auth's writes.
It serves no joins, leaving them to Better Auth.
`consumeOne` and `incrementOne` find the row, then delete or update by its ID with the original conditions kept, inside the client's transaction (lines 250–294).
`createSchema` lazily imports a generator that merges Better Auth's models into the app's schema file (lines 298–303; [schema-generator.ts](https://api.github.com/repositories/539768967/git/blobs/e4c8bb39131f5952ad0a139077ba61016d8a9735)).

**The hosted backend's component** ([entry 1](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/lib/community-adapters-data.ts#L14-L24); read at `40e57e4`; [source](https://api.github.com/repositories/958897561/git/blobs/9e4b52c9c1bc6602a11453d09fccfded352674a2)) runs each write as a mutation of the component, which declares `transaction: false` and leaves IDs to the backend (lines 226–258).
It lets the app attach triggers per model, run in the same mutation as the write (lines 329–378).
Its static schema can't change at runtime, so it splits Better Auth's suite into profiles, each a fixed schema for one option set: additional fields, a plugin table, a renamed field, renamed models.
It disables the tests that change the schema as they run ([adapter.test.ts, lines 29–128](https://api.github.com/repositories/958897561/git/blobs/84a98d021524d5c4138eacbc76c56d101626470a)).

### Other adapters on the list

The typed raw-SQL library's adapter ([entry 25](https://github.com/better-auth/better-auth/blob/f6947bd971ba6628e49bec8e54afa7a5bf87761c/docs/lib/community-adapters-data.ts#L278-L288); read at `c6993f5`) writes SQL it builds on the app's client.
Its transaction is opt-in, and on one SQLite connection overlapping requests are refused ([guide, line 55](https://api.github.com/repositories/1418220756/git/blobs/d83f8085973ea7c3435ad16a0e18f86222d8a5c3)).
It refuses a client with a naming plugin at compile time, since Better Auth reads and writes its own column names (line 51).
The rest of the list are database clients, not mapped onto application classes, and were not read in depth.
They are three for SurrealDB (entries 2–4), and one each for InstantDB (8), PocketBase (10), Firestore (11), Neo4j (14) and FileMaker OData (17).
Then come two for DynamoDB (18, 19), and one each for Azure Cosmos DB (20), Bun's SQL client (22), ArcadeDB (24) and Elasticsearch (26).

## What an adapter through the app's Models can learn

These are observations for the map's open tickets, not decisions.

### Reaching the app's Models (#732)

- Better Auth's names and Arbor's conventions differ.
  Better Auth's tables are singular camelCase keys (`user`, `twoFactor`), and `usePlural` only appends an `s`.
  An Arbor Model's table is its tableized Model name (`users`, `two_factors`), and its attributes are camelCase over snake_case columns (contract, "Declaring a Model").
  The adapters that survive renames resolve the class by Better Auth's model key (`modelKey`, or `getDefaultModelName`), as the document-service plugin and the validated model layer do, not by the physical table name the factory computes.
  Better Auth's field keys are camelCase, like Arbor's attribute names, so the factory's physical names may matter less to an adapter that works in attributes than to one that writes SQL.
- Every adapter that takes the application's classes needs a story for tables without one.
  The validated model layer routes unmapped tables to the raw collections.
  The document mapper and the second CMS adapter build a class from Better Auth's schema and merge the app's into it; the first CMS adapter builds every collection itself.
  The entity-repository adapter asks for `{}` until the classes are generated.
  Arbor's equivalents would be Models the adapter defines itself for tables the app has no Model for, or Arbor's portable bulk API for those tables.
- A class missing a field Better Auth writes is best caught early, with the table and fields named, as the validated model layer does.
  The schema-first adapter's message does the same, pointing at `npx auth generate`.
- A Model attribute Better Auth doesn't know must be optional or have a default, and a Model of a Better Auth table should leave timestamps to Better Auth, or reconcile them, since Better Auth sets `createdAt` and `updatedAt` itself.
- Better Auth's calls pass the adapter no context of the app's.
  The validated model layer warns that a model plugin which needs one fails.
  An Arbor callback on such a write could use only what the request's own async-local scope holds, such as the database `withDatabase` set.
- Joins (open on the map): the third unit-of-work adapter serves them the way Arbor's preloading works, one batched `IN` query per joined model, from `JoinConfig`'s `on.from` and `on.to`.
  The other class-based adapters that serve joins run one query per joined model or per row.
  None needs the app's declared associations.
  An adapter may also ignore `join` and return no joined data: the factory then runs the joined queries itself.

### Refused writes (#733)

- Only an `APIError` reaches the client with a status of its own.
  Any other error from creating a user is a 422 `FAILED_TO_CREATE_USER` on sign-up, with the error logged.
  A Model's refusal, a validation failure or an abort, could become an `APIError`, or stay an Arbor error and become that 422.
- A unique violation must stay a unique violation to Better Auth, or its first-writer-wins rows break.
  Arbor's `RecordNotUnique` carries the driver's error as `cause` (contract, "Constraint errors").
  `isUniqueViolation` follows `cause`, so it should recognise it on each database, which a test on each can confirm.
  The decorator-entity adapter shows the trap: its wrapper keeps only the message.
  A uniqueness validation that refuses the write before the database does would not look like one.
- `false` from a Better Auth before-hook already means "refused, return null"; a Model's refusal is a separate path, through the adapter's throw.

### Transactions (#734)

- Arbor has no interactive `transaction(async tx => …)` on any adapter (contract, "Batches"; ADR-0017).
  Better Auth's `transaction` is exactly that, so an Arbor adapter is where Better Auth already puts D1: `transaction: false`.
  Both adapters for one headless CMS, the hosted backend's component and the entity-repository adapter run that way too.
  With it, a sign-up that fails after the user is written leaves the user, and Better Auth still runs the after-hooks.
- The adapters with a transaction hand the callback a second adapter bound to the transaction's client, or keep the client in async-local storage and pass the same adapter.
  The decorator-entity adapter and the document-service plugin do the latter.
  Arbor's `withDatabase` is already async-local, but it isn't a transaction.
- `consumeOne` and `incrementOne` need a write that checks and changes one row atomically.
  Better Auth's fallback asks for a guarded `deleteMany` or `updateMany` that reports 0 or 1 affected rows, which Arbor's bulk `deleteAll` and `updateAll` give, with `rowsAffected`, but those skip validations and callbacks.
  The class-based adapters split here.
  The document-service plugin locks the row and writes through the CMS so hooks run.
  The third unit-of-work adapter and the access-policy adapter use a guarded native statement.
  One CMS adapter chooses per collection: one atomic statement when the collection has no hooks, its API otherwise.

### What `npx auth generate` writes (#735)

- The CLI writes one file and loads the auth config under Node with a stubbed `env`, so `createSchema` must work without a database and without Workers.
  A database object made from `env.DB` at config time is a proxy there.
- One SQL migration fits the CLI's one-file limit and what `arbor migrate` applies.
  Better Auth's own query-builder generator writes exactly that: one timestamped `.sql` file.
- Writing Models as well means several files.
  The adapters that do so either write them inside `createSchema` and return a summary as the one file, or ship their own command.
  The document-service plugin writes through its own builder and returns `true` to skip the CLI's write.
- Generators are imported lazily so their Node-only code stays out of the runtime bundle, which matters to Arbor's rule that `src/` uses no Node APIs.
- `--output` naming a directory hands the adapter `auth-schema.ts` in it, a TypeScript name, which an adapter writing SQL would rename or refuse.
- `npx auth migrate` refuses every adapter but the built-in one, so the guide would send users to `arbor migrate`.

### IDs (open on the map)

- Better Auth makes string IDs by default and passes them with `forceAllowId`, so a Model must accept a given string primary key, as an Arbor generated id does.
- Derived IDs make verification values and client assertions single-use through the primary key, only with the default or `"uuid"` generator.
  An adapter that lets the database or the Model make the key loses that, as the hosted backend's component shows.
- `"serial"` asks for integer keys the database makes, and `supportsNumericIds` says whether the adapter can.

### Running Better Auth's suite in CI (open on the map)

- The suite calls `runMigrations(options)` again whenever a test changes Better Auth's options, and expects the tables to match.
  For Arbor that means generating and applying a migration from the options, and having Models for the renamed and added tables.
- The adapters bound to application classes cope in one of three ways.
  They disable the tests that change the schema (36 in one).
  They split the suite into fixed profiles, one schema per option set.
  Or they run the suite only on tables without a class, and test the class path with their own tests.
- The harness calls the adapter factory again mid-test, and sets `transaction` to `undefined` between operations.
  An adapter that keeps state in its factory, or reads `transaction` back, has to tolerate both.
