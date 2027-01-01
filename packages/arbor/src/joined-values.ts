// Plucking a joined Model's attributes (#441): a dotted name (`"user.email"`, `"user.profile.bio"`) read from the table its join's path names, beside the Model's own.
import { associationOf } from "./association-fields.ts";
import { type Attribute, attributeFor } from "./attribute.ts";
import { compileSelect } from "./compiler.ts";
import type { ValueSource } from "./calculations.ts";
import { columnOf as checkedColumn } from "./metadata.ts";
import { refuseRandomDistinct } from "./encryption-refusals.ts";
import type { AssociationName, AttributesOf, TargetRecord } from "./model.ts";
import type { QueryDescription } from "./query.ts";
import { columnOf, sourceAt, tablesOf } from "./query-tables.ts";
import type { SelectItem } from "./sql/tree.ts";
import { joinAt, rootLevel } from "./where-conditions.ts";

/** Whether `name` names a joined Model's attribute: an association's path, then its attribute. */
export function isJoinedName(name: string): boolean {
  return name.includes(".");
}

/** One plucked value: its attribute, and the path of the join whose table holds it ("" for own). */
interface Plucked {
  readonly attribute: Attribute;
  readonly path: string;
}

/**
 * The rows of `names`' values, each a list in their order, read in one query: a joined name's
 * association must be joined, and its attribute one with a column.
 */
export async function joinedValues(
  { query, writer, runner }: Omit<ValueSource, "cached">,
  names: readonly string[],
  method: string,
): Promise<unknown[][]> {
  const plucked = names.map((name) => pluckedOf(query, name, method));
  refuseRandomDistinct(
    query,
    plucked.map(({ attribute }) => attribute),
  );
  const rows = await runner.rows(() =>
    compileSelect(writer(), query, projectionOf(query, plucked)),
  );
  return rows.map((row) =>
    plucked.map(({ attribute }, index) => attribute.read(row[aliasAt(index)])),
  );
}

/**
 * `name`'s attribute and its join's path, checked when the query is written: each association
 * must be declared (`UnknownAssociation`) and joined (`IncompatibleRelation`), and the attribute
 * have a column (`UnknownAttribute`).
 */
function pluckedOf(query: QueryDescription, name: string, method: string): Plucked {
  const associations = name.split(".");
  const given = associations.pop() ?? name;
  const caller = { root: query.model, method };
  const level = associations.reduce((parent, association) => {
    associationOf(parent.model, association);
    return joinAt(parent, association, caller);
  }, rootLevel(query));
  checkedColumn(level.model, given);
  return { attribute: attributeFor(level.model, given), path: level.path };
}

/** The SELECT list of `plucked`: each column, from its table, under a name of its own. */
function projectionOf(query: QueryDescription, plucked: readonly Plucked[]): SelectItem[] {
  const tables = tablesOf(query);
  return plucked.map(({ attribute, path }, index) => ({
    value: columnOf(path === "" ? tables.own : sourceAt(tables, path), attribute.name),
    alias: aliasAt(index),
  }));
}

/**
 * The name the value at `index` is selected as, so two attributes whose columns share a name
 * (each table's `id`) come back apart.
 */
function aliasAt(index: number): string {
  return `plucked_${index}`;
}

/**
 * `N` when `pluck` and `pick` take it for records `M`: one of their attributes, or a joined
 * Model's by its association's path (`"user.email"`, `"user.profile.bio"`). Otherwise the names
 * they take at the level `N` goes wrong, which the compiler shows in its error.
 * Checked a name at a time, as it's given: a union of every path would follow each association
 * of each Model joined, and refer back to the Models whose fields declare them.
 * @unnamed
 */
type PluckName<M, N> = N extends keyof AttributesOf<M> & string
  ? N
  : N extends `${infer A}.${infer Rest}`
    ? A extends AssociationName<M>
      ? `${A}.${PluckName<TargetRecord<M[A]>, Rest>}`
      : PluckNames<M>
    : PluckNames<M>;

/** The names `pluck` and `pick` take at one level: an attribute, or an association's path. */
type PluckNames<M> = (keyof AttributesOf<M> & string) | `${AssociationName<M>}.${string}`;

/**
 * `N`, as `pluck` and `pick` take it, inferred from the name given: itself when `PluckName`
 * takes it, else the names it could have been.
 * @unnamed
 */
export type PluckArgument<M, N> = N extends PluckName<M, N> ? N : PluckName<M, N>;

/** Each of the names `K`, checked as `PluckArgument` checks one. @unnamed */
export type PluckList<M, K extends readonly string[]> = {
  [I in keyof K]: PluckArgument<M, K[I]>;
};

/**
 * The value `pluck` reads for `N`: the attribute's own type, or a joined attribute's, or `null`
 * when a `leftJoins` row has no linked record.
 * @unnamed
 */
export type PluckValue<M, N> = N extends keyof AttributesOf<M>
  ? AttributesOf<M>[N]
  : N extends `${infer A}.${infer Rest}`
    ? A extends AssociationName<M>
      ? PluckValue<TargetRecord<M[A]>, Rest> | null
      : never
    : never;
