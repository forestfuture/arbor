// `arborAdapter` (#747): Better Auth's database adapter on Arbor, built with Better Auth's `createAdapterFactory`, its tables served through Models.
import type { EpochStorage } from "@forestfuture/arbor";
import type { AnyDatabase } from "@forestfuture/arbor/adapter";
import type { BetterAuthOptions } from "better-auth";
import { createAdapterFactory } from "better-auth/adapters";
import { checkedOnFirstUse } from "./checks.ts";
import { createSchema } from "./generate.ts";
import { operations } from "./operations.ts";
import { servedTables, type ModelClass, type ServedTables } from "./tables.ts";

/** What `arborAdapter` takes. */
export interface ArborAdapterOptions {
  /**
   * The app's Models, by Better Auth's model key (`user`, `session`, a plugin's `twoFactor`). A
   * table it leaves out is served by a Model the adapter builds from Better Auth's schema.
   */
  models?: Readonly<Record<string, ModelClass>>;
  /**
   * The Database every query goes through. Without it, each query finds its database as a
   * Model's own query does: the request's `withDatabase`, or else the Model's binding.
   */
  database?: AnyDatabase;
  /**
   * How the Models it builds keep a datetime, as the database's `datetimeStorage` in
   * `arbor.jsonc` says (#915): `"unixSeconds"` or `"unixMilliseconds"`. Without it, as the
   * generated schema the mapped Models are built on says, or else ISO text.
   */
  datetimeStorage?: EpochStorage;
}

/**
 * Better Auth's database adapter on Arbor: `betterAuth({ database: arborAdapter() })`. Better
 * Auth's flows run without a transaction, as Arbor has no interactive ones, and each key is made
 * by the `static generateId` of the table's Model, unless Better Auth's own `generateId` is set.
 */
export function arborAdapter({ models = {}, database, datetimeStorage }: ArborAdapterOptions = {}) {
  return (options: BetterAuthOptions) => {
    let tables: ServedTables | undefined;
    return createAdapterFactory({
      config: {
        adapterId: "arbor",
        adapterName: "Arbor",
        supportsBooleans: true,
        supportsDates: true,
        supportsJSON: true,
        supportsArrays: true,
        supportsNumericIds: true,
        supportsUUIDs: false,
        transaction: false,
        customIdGenerator: ({ model }) => tables!(model).model.generateId("id"),
      },
      adapter: ({ schema, options: current, getFieldName, getDefaultModelName }) => {
        tables = checkedOnFirstUse(servedTables(schema, current, models, datetimeStorage), current);
        const served = operations(tables, database, {
          fieldName: (model, field) => getFieldName({ model, field }),
          modelKey: getDefaultModelName,
        });
        return {
          ...served,
          createSchema: ({ tables: schema, file }) =>
            createSchema({ schema, options: current, models, datetimeStorage }, file),
        };
      },
    })(options);
  };
}
