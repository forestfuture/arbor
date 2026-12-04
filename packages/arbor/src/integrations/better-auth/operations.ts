// Better Auth's adapter operations on Arbor's Models (#747, #748): `create`, `update` and `delete` through records, a refused validation as Better Auth's 422, the bulk writes as one statement each, and the reads, with their one-to-one joins (#750); each table through its served Model.
import { RecordInvalid, type Model } from "@forestfuture/arbor";
import type { AnyDatabase } from "@forestfuture/arbor/adapter";
import type { CleanedWhere, CustomAdapter, ModelTarget } from "better-auth/adapters";
import { APIError } from "better-auth/api";
import { attachJoins, type JoinedRows, type Row } from "./joins.ts";
import type { ModelClass, ServedTable, ServedTables } from "./tables.ts";
import { withWhere, type Query } from "./where.ts";

/** The parts of a Relation the operations use, beyond narrowing it. */
interface Rows extends Query {
  order(spec: Record<string, "asc" | "desc">): Rows;
  limit(count: number): Rows;
  offset(count: number): Rows;
  select(...attributes: string[]): Rows;
  take(): Promise<Model | null>;
  toArray(): Promise<Model[]>;
  count(): Promise<number>;
  createOrThrow(attributes: Record<string, unknown>): Promise<Model>;
  updateAll(attributes: Record<string, unknown>): Promise<number>;
  deleteAll(): Promise<number>;
}

/** A record, as the adapter updates it, with attributes its Model's type doesn't name. */
interface Updatable {
  updateOrThrow(attributes: Record<string, unknown>): Promise<unknown>;
}

/** A record's values, as Better Auth reads them. */
function rowOf(record: Model, table: ServedTable): Row {
  const row: Row = {};
  for (const [attribute, value] of Object.entries(record.attributes())) {
    row[table.fieldOf(attribute)] = value;
  }
  return row;
}

/** What the operations take from Better Auth's factory, for its names. */
export interface Naming {
  /** A field's column name, as Better Auth gives the adapter a field: `fieldName(model, field)`. */
  fieldName(model: string, field: string): string;
  /** A table's model key, from its name, where Better Auth leaves out `modelKey`. */
  modelKey(model: string): string;
}

/** Better Auth's values, keyed by the attributes that hold them. */
function attributesOf(data: Record<string, unknown>, table: ServedTable): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(data).map(([field, value]) => [table.attributeOf(field), value]),
  );
}

/** What every operation works with: each table's Model and rows, by Better Auth's model key. */
interface Context {
  /** The table Better Auth names, by its `modelKey` or else its name. */
  table(target: ModelTarget): ServedTable;
  /** A query over a table's rows, through the database every query goes through. */
  start(table: ServedTable): Rows;
  /** A field name from Better Auth's `select` or `sortBy`, as its attribute. */
  attributeFor(table: ServedTable, field: string): string;
}

/** The rows of `table` that Better Auth's `where` matches. */
function matching(
  context: Context,
  table: ServedTable,
  where: readonly CleanedWhere[] | undefined,
) {
  return withWhere(context.start(table), where, table, () => context.start(table)) as Rows;
}

/**
 * A record write whose refused validation reaches the person as Better Auth's 422, with the
 * record's full messages and the `RecordInvalid` as its cause. Every other error passes on as it
 * is: Better Auth reads a unique violation's driver error, and answers the rest itself.
 */
async function answeringInvalid<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (!(error instanceof RecordInvalid)) throw error;
    const message = error.record.errors.fullMessages().join(", ");
    const code = "VALIDATION_ERROR";
    throw APIError.from("UNPROCESSABLE_ENTITY", { code, message }, { cause: error });
  }
}

/** A joined table's rows whose field holds one of the base rows' keys, as Better Auth reads them. */
function joinedRowsOf(context: Context): JoinedRows {
  return async (target, field, values) => {
    const table = context.table(target);
    // A key list is Better Auth's `in` value: its type has no bigint, which no key read back holds.
    const value = values as CleanedWhere["value"];
    const where = [{ field, value, operator: "in", connector: "AND", mode: "sensitive" } as const];
    const records = await matching(context, table, where).toArray();
    return records.map((record) => rowOf(record, table));
  };
}

/** The reads: `findOne`, `findMany` and `count`, serving their one-to-one joins. */
function reads(context: Context): Pick<CustomAdapter, "findOne" | "findMany" | "count"> {
  const selecting = (rows: Rows, table: ServedTable, select: readonly string[] | undefined) =>
    select === undefined
      ? rows
      : rows.select(...select.map((field) => context.attributeFor(table, field)));
  const joinedRows = joinedRowsOf(context);
  return {
    async findOne({ where, select, join, ...target }) {
      const table = context.table(target);
      const record = await selecting(matching(context, table, where), table, select).take();
      if (record === null) return null;
      const row = rowOf(record, table);
      await attachJoins([row], join, joinedRows);
      return row as never;
    },
    async findMany({ where, limit, offset, sortBy, select, join, ...target }) {
      const table = context.table(target);
      let rows = selecting(matching(context, table, where), table, select).limit(limit);
      if (offset !== undefined) rows = rows.offset(offset);
      if (sortBy !== undefined) {
        rows = rows.order({ [context.attributeFor(table, sortBy.field)]: sortBy.direction });
      }
      const found = (await rows.toArray()).map((record) => rowOf(record, table));
      await attachJoins(found, join, joinedRows);
      return found as never[];
    },
    async count({ where, ...target }) {
      return matching(context, context.table(target), where).count();
    },
  };
}

/**
 * The writes: `create`, `update` and `delete` through a record, so its Model's validations and
 * callbacks run, a refused validation reaching the person as a 422; `updateMany` and `deleteMany`
 * as one statement each, counting the rows matched.
 */
function writes(
  context: Context,
): Pick<CustomAdapter, "create" | "update" | "updateMany" | "delete" | "deleteMany"> {
  return {
    async create({ data, ...target }) {
      const table = context.table(target);
      const attributes = attributesOf(data, table);
      const record = await answeringInvalid(() => context.start(table).createOrThrow(attributes));
      return rowOf(record, table) as typeof data;
    },
    async update({ where, update, ...target }) {
      const table = context.table(target);
      const record = await matching(context, table, where).take();
      if (record === null) return null;
      const changes = attributesOf(update as Record<string, unknown>, table);
      await answeringInvalid(() => (record as unknown as Updatable).updateOrThrow(changes));
      return rowOf(record, table) as never;
    },
    async updateMany({ where, update, ...target }) {
      const table = context.table(target);
      return matching(context, table, where).updateAll(attributesOf(update, table));
    },
    async delete({ where, ...target }) {
      const record = await matching(context, context.table(target), where).take();
      if (record !== null) await record.destroyOrThrow();
    },
    async deleteMany({ where, ...target }) {
      return matching(context, context.table(target), where).deleteAll();
    },
  };
}

/**
 * A query over a Model's rows: through `database` when one is given, else through the Model's
 * own database. The Model is built at runtime, so its rows are typed as the operations use them.
 */
function rowsOf(model: ModelClass, database: AnyDatabase | undefined): Rows {
  const relation: unknown =
    database === undefined
      ? (model as unknown as { all(): unknown }).all()
      : database.model(model as never);
  return relation as Rows;
}

/**
 * The adapter's operations, each on the table Better Auth names by its model key. With `database`,
 * every query goes through it; without, through the Model's own database: the request's
 * `withDatabase`, or else its binding.
 */
export function operations(
  tables: ServedTables,
  database: AnyDatabase | undefined,
  naming: Naming,
): CustomAdapter {
  const context: Context = {
    table: ({ model, modelKey }) => tables(modelKey ?? naming.modelKey(model)),
    start: ({ model }) => rowsOf(model, database),
    attributeFor: (table, field) => table.attributeOf(naming.fieldName(table.modelKey, field)),
  };
  return { ...reads(context), ...writes(context) };
}
