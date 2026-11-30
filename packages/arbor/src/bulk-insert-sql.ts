// A bulk insert's SQL: its rows bound as JSON, and what it does when a row clashes with a unique index (skip it, or update it, #36, #451).
import { insertRowsTrees } from "./prototype-sql-tree/build-insert.ts";
import { compileInsertRowsOnMain, sameAsMain } from "./prototype-sql-tree/old-sql.ts";
import type { CompiledSql } from "./compiler.ts";
import type { Dialect } from "./dialect.ts";
import type { Model, ModelClass } from "./model.ts";

/**
 * What an insert does when a row conflicts with a unique index: skip it, or update it; through
 * an owner's hasMany, only a row that already has the `ownedBy` values the new row has (#451).
 */
export type Conflict =
  | { kind: "skip" }
  | {
      kind: "update";
      /** The attributes the conflict matches on, by their own names, never an alias (#532). */
      uniqueBy: readonly string[];
      /** What it updates, once resolved against the rows: none of what a clash keeps (#575). */
      update?: readonly string[];
      /** What `onDuplicate` sets each attribute it names to (#531). */
      set?: readonly AttributeSet[];
      touch?: string | undefined;
      ownedBy: readonly string[];
    };

/** An attribute an update sets, and to what: a fragment, a value, or its incoming value. */
export interface AttributeSet {
  readonly name: string;
  readonly value: unknown;
}

/** A bulk insert: its attributes, each row's values, what a conflict does, and what it returns. */
export interface BulkInsert {
  names: readonly string[];
  rows: readonly (readonly unknown[])[];
  conflict?: Conflict | undefined;
  returning: readonly string[];
}

/**
 * `INSERT` of several rows, all with the attributes `names`, bound as one JSON parameter, which
 * the dialect reads them from: one statement and one bound value for the rows, whatever their
 * number, besides the values a conflict's `onDuplicate` binds (#531). Rows whose JSON would pass the
 * dialect's `maxValueBytes` take several statements, and a row whose JSON alone would pass it
 * binds each of its values apart, as `compileInsert` does (#392).
 */
export function compileInsertRows(
  dialect: Dialect,
  model: ModelClass<Model>,
  insert: BulkInsert,
): CompiledSql[] {
  // PROTOTYPE (#660): built as trees, then written by the database's writer.
  const trees = insertRowsTrees(model, insert, dialect.maxValueBytes).map((tree) => ({
    ...dialect.writer.write(tree),
    model,
  }));
  const main = compileInsertRowsOnMain(dialect, model, insert);
  if (main.length !== trees.length) throw new Error("PROTOTYPE: statement counts differ");
  main.forEach((statement, index) => sameAsMain(dialect, statement, trees[index]!));
  return trees;
}
