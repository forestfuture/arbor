# Arbor ORM

`@forestfuture/arbor` is Arbor, an Active Record ORM for TypeScript on [Cloudflare D1](https://developers.cloudflare.com/d1/), PostgreSQL, MySQL, and SQLite, for [Cloudflare Workers](https://developers.cloudflare.com/workers/), Node.js, and Bun: Models with validations, callbacks, associations, and change tracking; lazy, composable queries; and a predictable save lifecycle. It talks to a database through an adapter it ships with: `@forestfuture/arbor/d1` for [D1](https://developers.cloudflare.com/d1/), `@forestfuture/arbor/postgresql` for Postgres, with your own `pg`, `@forestfuture/arbor/mysql` for MySQL and MariaDB, with your own `mysql2`, and `@forestfuture/arbor/sqlite` for a SQLite file on Node.js or Bun, through the built-in `node:sqlite` or your own `better-sqlite3`.

```sh
npm install @forestfuture/arbor
```

Name your database, generate a Model and its table, then use it in your app:

```sh
npx arbor init
npx arbor g model Post 'title:string!' publishedAt:datetime
npx arbor migrate
```

Without `@forestfuture/arbor` installed, `npx arbor` runs a different npm package named `arbor`.

```ts
import { Post } from "./models/post";

const drafts = await Post.where({ publishedAt: null })
  .order({ createdAt: "desc" })
  .limit(10)
  .toArray();
```

The package also installs the `arbor` command, which generates the schema, Models and migrations, applies migrations, and opens a console. It ships the guide for its own version as `llms-full.txt`, and an agent skill in `skills/arbor/`.

The guide is at [arbor.forestfuture.dev](https://arbor.forestfuture.dev). Coming from an earlier release? See [Upgrading](https://arbor.forestfuture.dev/upgrading). The source is on [GitHub](https://github.com/forestfuture/arbor).
