---
title: Schema and ApplicationRecord
description: "Arbor reads a table’s columns from your migrated local database when you generate the schema, not when your Worker runs."
seo:
  description: "Why Arbor generates a Model’s attributes from your migrated database when you run arbor migrate or arbor schema, and how the generated schema compares to Rails’."
---

## Migrations are the source of truth

Tables are created and changed by **migrations**: numbered SQL files that `arbor migrate` applies in order, recording each one in the database, so each runs once. On D1, Wrangler applies them and records them in a `d1_migrations` table, and Cloudflare’s [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/) guide covers its side. On the other databases, the command applies them itself and records them in `schema_migrations`. Arbor’s generators write migrations for you, but any migration works, however it was written.

A Model never redeclares its columns. If it did, the migration and the Model would say the same thing twice (`price_cents INTEGER NOT NULL`, then `priceCents: { type: "integer", null: false }`), and could drift apart.

## The generated schema

TypeScript needs to know a Model’s attributes before your code runs, to type `product.priceCents` and check `Product.where({ … })`. And an app shouldn’t ask its database for its tables on every request. So instead of reading the database at runtime, `arbor migrate` applies your migrations to your local database, then reads each table’s columns from it and writes them to `src/db/schema.ts`. `arbor schema` does that second step on its own.

That file is to Arbor what `db/schema.rb` is to Rails: a document of every table, regenerated after each migration, never edited by hand, and committed, so each schema change shows up as a readable diff next to its migration. Its header names the latest migration applied. In CI, `arbor migrate --check` migrates a fresh local database and catches a schema someone forgot to regenerate.

After the tables, the file holds `schema`: the database’s binding, every table, and the list of your Models. Last come type declarations that add each table’s attributes to its Model’s class. They’re types only, so the file still imports nothing when your Worker runs.

Columns become attributes by convention, as Rails’ do: the column’s declared type first (`INTEGER` is an `integer`, `DATETIME` a `datetime`), then, for plain `TEXT` and `INTEGER` columns, its name (`created_at` is a `datetime`). The [Command line](./command-line#mapping-columns-to-attributes) reference lists every rule. When a column’s type isn’t what your app means (JSON in a plain `TEXT` column, say), an override in the Model says so, without touching the table.

## How a Model gets its attributes

A Model extends your app’s base class, with nothing else on the `extends` line:

```ts
import { ApplicationRecord } from "./application-record";

export class Product extends ApplicationRecord {}
```

TypeScript can’t give a class types from its name. So `arbor schema` loads your Model files, finds `Product`, and writes a declaration giving the `Product` class the `products` table’s attributes. That’s why the schema is generated from your Models as well as your tables, and why it changes when you add or rename a Model.

When your Worker runs, `Product` finds its attributes the first time it’s used. Its table comes from its [name](./models#naming-models), and the table’s attributes from the schema that `ApplicationRecord` holds. The schema lists each Model by that name, and a Model missing from the list throws `InvalidModel`, telling you to run `arbor schema`. Without that check, a development server, which doesn’t type-check, would run a Model whose types were never generated.

`ApplicationRecord` itself is a file in your app, `src/models/application-record.ts`, which `arbor schema` writes once. It’s an abstract class that holds the generated schema, and it’s where behavior shared by every Model goes. See [Shared behavior](./shared-behavior).

A Model can still declare its attributes itself, with `define`, for a view or a table your migrations don’t make. See [Models](./models#declaring-attributes-yourself).
