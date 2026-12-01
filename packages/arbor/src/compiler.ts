// Turns a QueryDescription into a select's SQL tree, which its database's writer writes, and an update or a delete into SQL text and bound values; and what a compiled statement is: SQL, or a tree its database's writer writes (ADR-0026).
import { type Attribute, attributeFor, noMatch } from "./attribute.ts";
import { isIgnoringColumns } from "./table-names.ts";
import type { Model, ModelClass } from "./model.ts";
import { Comparison } from "./comparisons.ts";
import { comparisonOf, equalityOf } from "./condition-values.ts";
import {
  Either,
  LinkedTo,
  isJoining,
  JoinedOrder,
  Negated,
  JoinedConditions,
  type Condition,
  type OrderTerm,
  type QueryDescription,
} from "./query.ts";
import {
  ColumnReference,
  ColumnValue,
  IncomingReference,
  incomingRefusal,
  SafeSql,
} from "./sql.ts";
import { writeUntypedValue } from "./conversion.ts";
import { valueMark } from "./dialect.ts";
import { isMixedType } from "./linked-keys.ts";
import { boundValue } from "./filtering.ts";
import type { SqlWriter } from "./sql/sql-writer.ts";
import type * as Tree from "./sql/tree.ts";
import {
  type Expr,
  type Join,
  param,
  type Predicate,
  type Raw,
  type Select,
  type SelectItem,
  type SqlTree,
  type StoredColumn,
} from "./sql/tree.ts";
import {
  columnIn,
  columnOf,
  ownSource,
  quoteIdentifier,
  sourceAt,
  unqualifiedSource,
  tablesOf,
  type Source,
  type Tables,
} from "./query-tables.ts";

/** One SQL statement ready to send, with the Model whose table it reads or writes. */
export interface CompiledSql {
  sql: string;
  params: unknown[];
  model: ModelClass<Model>;
}

/**
 * A statement compiled as a tree, which its database's writer writes when the statement is sent:
 * a record's insert is compiled before its database is known (ADR-0026).
 */
export interface CompiledTree {
  tree: SqlTree;
  model: ModelClass<Model>;
}

/** A compiled statement: its SQL, or its tree for the database's writer to write. */
export type Compiled = CompiledSql | CompiledTree;

/** Whether `compiled` is SQL already, which a dialect can wrap in more SQL. */
export function isCompiledSql(compiled: Compiled): compiled is CompiledSql {
  return !("tree" in compiled);
}

/** What `toSql()` shows: a query's SQL, with its values bound apart from it (ADR-0006). */
export interface QuerySql {
  sql: string;
  params: unknown[];
}

/** `compiled` as `toSql()` shows it: the values D1 binds, and not the Model it is for. */
export function querySql({ sql, params }: CompiledSql): QuerySql {
  return { sql, params: params.map(boundValue) };
}

/**
 * What a SELECT lists: values the library built, never the caller, or the columns of
 * `attributes` (every column when it's undefined), qualified when the query joins.
 */
export type Projection =
  | readonly SelectItem[]
  | { readonly attributes: readonly string[] | undefined };

/** Where a condition is compiled: the query's tables, and the one it's about. */
interface Context {
  readonly tables: Tables;
  readonly source: Source;
}

/**
 * `projection` is the SELECT list; by default, the columns of the query's `select`. With
 * `grouping`, the rows are grouped by the list's first columns, one for each of its terms.
 */
export function compileSelect(
  writer: SqlWriter,
  query: QueryDescription,
  projection: Projection = { attributes: query.select },
  grouping?: Grouping,
): CompiledSql {
  return { ...writer.write(selectOf(query, projection, grouping)), model: query.model };
}

/** `query`'s select: what it lists, its tables, conditions, grouping, order and pagination. */
function selectOf(query: QueryDescription, projection: Projection, grouping?: Grouping): Select {
  const tables = tablesOf(query);
  const context: Context = { tables, source: tables.own };
  return {
    kind: "select",
    distinct: query.distinct === true,
    columns: "attributes" in projection ? columnsOf(tables.own, projection.attributes) : projection,
    from: tables.own.name,
    joins: joinsOf(context),
    ...(query.conditions.length > 0 && { where: allOf(context, query.conditions) }),
    ...(grouping !== undefined && { grouping: groupByOf(context, grouping) }),
    order: query.order.map((term) => orderTermOf(context, term)),
    ...(query.limit !== undefined && { limit: param(query.limit) }),
    ...(query.offset !== undefined && { offset: param(query.offset) }),
  };
}

/** Each joined table's `INNER JOIN` or `LEFT OUTER JOIN`, on its link and its scope's conditions. */
function joinsOf(context: Context): Join[] {
  return context.tables.joined.map(({ join, parent, source, alias }) => {
    const sides = linkSides(
      {
        column: columnOf(parent, join.ownerAttribute),
        attribute: attributeFor(parent.model, join.ownerAttribute),
      },
      {
        column: columnOf(source, join.targetAttribute),
        attribute: attributeFor(join.model, join.targetAttribute),
      },
    );
    const on: Predicate[] = [
      { kind: "compare", operator: "=", left: sides.linked, right: sides.key },
    ];
    if (join.on.length > 0) on.push(allOf({ ...context, source }, join.on));
    const kind = join.kind === "inner" ? "inner" : "leftOuter";
    return { kind, table: join.model.table, ...(alias !== undefined && { alias }), on };
  });
}

/** One side of a link: its column, and its attribute. */
export interface LinkSide {
  column: Expr;
  attribute: Attribute;
}

/**
 * A link's two sides as SQL compares them, `linked`'s column with the `key` selected for it. A
 * mixed-type link compares as text (#596): its integer or uuid side is cast, so text that isn't
 * the key's own text form links to nothing, and no text is parsed as another type. Any other key
 * is selected as its database compares it with the linked column, across number types (#625).
 */
function linkSides(linked: LinkSide, key: LinkSide): { linked: Expr; key: Expr } {
  if (isMixedType(key.attribute, linked.attribute)) {
    return { linked: textOf(linked), key: textOf(key) };
  }
  return {
    linked: linked.column,
    key: {
      kind: "linkedKey",
      key: key.column,
      keyColumn: storedColumn(key.attribute),
      linked: storedColumn(linked.attribute),
    },
  };
}

/** An attribute's column as its table holds it. */
const storedColumn = ({ table, column, storedType }: Attribute): StoredColumn => ({
  table,
  column,
  storedType,
});

/** A link's side as text: a text attribute's column as it is, any other's cast. */
const textOf = ({ column, attribute }: LinkSide): Expr =>
  attribute.storedType === "string" ? column : { kind: "asText", value: column };

/** A link's side as text, as SQL: a text attribute's quoted column as it is, any other's cast. */
export const asText = ({ column, attribute }: { column: string; attribute: Attribute }) =>
  attribute.storedType === "string" ? column : `CAST(${column} AS TEXT)`;

/** Conditions ANDed together as one predicate; no conditions matches everything. */
function allOf(context: Context, conditions: readonly Condition[]): Predicate {
  return { kind: "and", terms: conditions.map((condition) => conditionOf(context, condition)) };
}

/** One condition as a single predicate. */
function conditionOf(context: Context, condition: Condition): Predicate {
  const { source } = context;
  if (condition instanceof Either) {
    return { kind: "or", terms: [allOf(context, condition.left), allOf(context, condition.right)] };
  }
  if (condition instanceof Negated) {
    return { kind: "not", term: conditionOf(context, condition.condition) };
  }
  if (condition instanceof SafeSql) return fragmentOf(condition, source);
  if (condition instanceof LinkedTo) return linkedToOf(context, condition);
  if (condition instanceof JoinedConditions) {
    return allOf(
      { ...context, source: sourceAt(context.tables, condition.path) },
      condition.conditions,
    );
  }
  const terms = Object.entries(condition).map(([name, value]) => {
    const compared = {
      column: columnOf(source, name),
      attribute: attributeFor(source.model, name),
    };
    return value instanceof Comparison
      ? comparisonOf(compared, value)
      : equalityOf(compared, value);
  });
  return { kind: "and", terms };
}

/**
 * `attr IN (SELECT key FROM … WHERE …)`: the keys of the records `owners` finds. With a limit
 * or offset, its order picks those records; without, it's left out, as it can't change them.
 * The key is selected so it compares with `attr` as a condition would, across key types.
 */
function linkedToOf({ source }: Context, { attribute, owners, ownerKey }: LinkedTo): Predicate {
  const sides = linkSides(
    { column: columnOf(source, attribute), attribute: attributeFor(source.model, attribute) },
    {
      column: columnOf(ownSource(owners), ownerKey),
      attribute: attributeFor(owners.model, ownerKey),
    },
  );
  const limited = owners.limit !== undefined || owners.offset !== undefined;
  const order = limited ? owners.order : [];
  // A distinct() with includes selects every column (a distinct select() can't be preloaded),
  // so the primary key already makes each row distinct: left out, it changes nothing.
  const select = selectOf({ ...owners, order, distinct: false }, [{ value: sides.key }]);
  const subquery: Tree.Limited | Select = limited ? { kind: "limited", select } : select;
  return { kind: "in", value: sides.linked, subquery };
}

/** A fragment: its text kept as opaque parts, and what it interpolates as nodes. */
function fragmentOf(fragment: SafeSql, source: Source): Raw {
  const parts: (string | Expr)[] = [fragment.strings[0] ?? ""];
  fragment.values.forEach((value, index) => {
    parts.push(fragmentValueOf(value, source), fragment.strings[index + 1] ?? "");
  });
  return { kind: "raw", parts };
}

/** One of a fragment's values: a column, an incoming value, or a value bound. */
function fragmentValueOf(value: unknown, source: Source): Expr {
  if (value instanceof ColumnReference) return columnOf(source, value.attribute);
  if (value instanceof IncomingReference) {
    if (source.allowsIncoming !== true) throw incomingRefusal(value.attribute);
    return { kind: "incoming", column: attributeFor(source.model, value.attribute).column };
  }
  if (value instanceof ColumnValue) {
    // Normalized as an assigned value is (#354).
    const attribute = attributeFor(source.model, value.attribute);
    return param(attribute.boundCell(attribute.storeNormalized(value.assigned)));
  }
  return param(writeUntypedValue(value));
}

/** SQL already written, with `valueMark` where each of `params` binds, as a tree's part. */
function prewritten(sql: string, params: readonly unknown[]): Raw {
  const [first = "", ...rest] = sql.split(valueMark);
  const parts: (string | Expr)[] = [first];
  rest.forEach((text, index) => parts.push(param(params[index]), text));
  return { kind: "raw", parts };
}

/** An attribute and the value to write to it. */
export type Assignment = readonly [attribute: string, value: unknown];

/** ` RETURNING` the whole row, or the columns of `attributes`, or nothing when there are none. */
function compileReturning(
  model: ModelClass<Model>,
  attributes: readonly string[] | undefined,
): string {
  if (attributes?.length === 0) return "";
  return ` RETURNING ${columnsIn(unqualifiedSource(model), attributes)}`;
}

/**
 * `UPDATE … SET … WHERE <primary key> = ?` for the given attribute values, or an `sql`
 * fragment's sets, `RETURNING` the `returning` attributes. `storedKey` is the key as stored in
 * D1 (the row's key before any change to it), so it's bound as-is.
 */
export function compileUpdate(
  model: ModelClass<Model>,
  changes: readonly Assignment[] | SafeSql,
  storedKey: unknown,
  returning: readonly string[] = [],
): CompiledSql {
  const params: unknown[] = [];
  const sets = compileSets(model, changes, params);
  const primaryKey = attributeFor(model, model.primaryKey);
  attributeFor(model, model.primaryKey).bindCells(params, storedKey);
  const returned = compileReturning(model, returning);
  return {
    sql: `UPDATE ${quoteIdentifier(model.table)} SET ${sets} WHERE ${quoteIdentifier(primaryKey.column)} = ${valueMark}${returned}`,
    params,
    model,
  };
}

/** `"col" = ?, …` for attribute values, or an `sql` fragment's own text. */
function compileSets(
  model: ModelClass<Model>,
  changes: readonly Assignment[] | SafeSql,
  params: unknown[],
): string {
  if (changes instanceof SafeSql) return compileFragment(changes, unqualifiedSource(model), params);
  return changes
    .map(([name, value]) => {
      const attribute = attributeFor(model, name);
      attribute.bind(params, value);
      return `${quoteIdentifier(attribute.column)} = ${valueMark}`;
    })
    .join(", ");
}

/**
 * The WHERE clause for writing to the rows `query` describes: its conditions;
 * with a limit or offset, or joins (#24), `<primary key> IN (SELECT <primary key> … ORDER …
 * LIMIT … OFFSET)`; `1 = 0` for `none()`. Order without a limit, select and includes don't
 * matter to a write.
 */
function compileTarget(writer: SqlWriter, query: QueryDescription, params: unknown[]): string {
  if (query.none) return " WHERE 1 = 0";
  const key = columnIn(unqualifiedSource(query.model), query.model.primaryKey);
  if (!hasLimitOrOffset(query) && !isJoining(query)) {
    if (query.conditions.length === 0) return "";
    const tables = tablesOf(query);
    const where = allOf({ tables, source: tables.own }, query.conditions);
    return ` WHERE ${writer.predicate(where, { params })}`;
  }
  const inner = compileSelect(writer, { ...query, distinct: false }, [
    { value: columnOf(ownSource(query), query.model.primaryKey) },
  ]);
  params.push(...inner.params);
  return ` WHERE ${key} IN (${inner.sql})`;
}

/** `UPDATE … SET … WHERE …` for every row `query` describes. */
export function compileUpdateAll(
  writer: SqlWriter,
  query: QueryDescription,
  changes: readonly Assignment[] | SafeSql,
): CompiledSql {
  const params: unknown[] = [];
  const sets = compileSets(query.model, changes, params);
  const target = compileTarget(writer, query, params);
  const sql = `UPDATE ${quoteIdentifier(query.model.table)} SET ${sets}${target}`;
  return { sql, params, model: query.model };
}

/** `DELETE … WHERE …` for every row `query` describes. */
export function compileDeleteAll(writer: SqlWriter, query: QueryDescription): CompiledSql {
  const params: unknown[] = [];
  const target = compileTarget(writer, query, params);
  const sql = `DELETE FROM ${quoteIdentifier(query.model.table)}${target}`;
  return { sql, params, model: query.model };
}

/** `DELETE … WHERE <primary key> = ?`, with the key as stored in D1. */
export function compileDelete(model: ModelClass<Model>, storedKey: unknown): CompiledSql {
  const { column } = attributeFor(model, model.primaryKey);
  const params: unknown[] = [];
  attributeFor(model, model.primaryKey).bindCells(params, storedKey);
  return {
    sql: `DELETE FROM ${quoteIdentifier(model.table)} WHERE ${quoteIdentifier(column)} = ${valueMark}`,
    params,
    model,
  };
}

/**
 * The attributes a whole row reads: none, meaning `*`, or the declared ones when the Model
 * ignores some of its table's columns (not its virtual attributes, which have none, #356).
 */
function wholeRow(model: ModelClass<Model>): readonly string[] | undefined {
  if (!isIgnoringColumns(model)) return undefined;
  return [...model.attributeDefinitions]
    .filter(([, { virtual }]) => !virtual)
    .map(([name]) => name);
}

/** The columns of `source`'s `attributes`, or its whole row, as SQL. */
function columnsIn(source: Source, attributes: readonly string[] | undefined): string {
  const names = attributes ?? wholeRow(source.model);
  if (names === undefined) return source.qualified ? `${quoteIdentifier(source.name)}.*` : "*";
  return names.map((name) => columnIn(source, name)).join(", ");
}

/** The columns of `source`'s `attributes`, or its whole row, as a select lists them. */
function columnsOf(source: Source, attributes: readonly string[] | undefined): SelectItem[] {
  const names = attributes ?? wholeRow(source.model);
  if (names === undefined) {
    return [{ value: { kind: "allColumns", ...(source.qualified && { table: source.name }) } }];
  }
  return names.map((name) => ({ value: columnOf(source, name) }));
}

/**
 * Counts over the whole query as a subquery, so `count()` always equals the number of
 * rows `toArray()` would return (including limit, offset, select and distinct).
 * `count(attr)` counts non-null values, or distinct non-null values after `distinct()`. With a
 * limit or offset too, the limit and offset pick from the distinct values.
 */
export function compileCount(
  writer: SqlWriter,
  query: QueryDescription,
  attribute?: string,
): CompiledSql {
  const toCount = queryToCount(query);
  if (attribute === undefined) return countOver(compileSelect(writer, toCount), "*");
  const column = columnIn(unqualifiedSource(query.model), attribute);
  if (query.distinct && hasLimitOrOffset(query)) {
    // The limit and offset pick from the distinct values, the ones
    // `pluck(attr)` returns, and the non-null ones are counted (#250). A `DISTINCT` on the
    // outer `COUNT` would count what's left of every row.
    return countOver(compileSelect(writer, toCount, { attributes: [attribute] }), column);
  }
  const inner = compileSelect(writer, { ...toCount, select: undefined, distinct: false });
  return countOver(inner, query.distinct ? `DISTINCT ${column}` : column);
}

/** `SELECT COUNT(<counted>)` over `inner` as a subquery. */
function countOver(inner: CompiledSql, counted: string): CompiledSql {
  return { ...inner, sql: `SELECT COUNT(${counted}) AS count FROM (${inner.sql}) AS counted` };
}

/** The SQL aggregate each calculation compiles to (#344). */
const AGGREGATES = { sum: "SUM", average: "AVG", minimum: "MIN", maximum: "MAX" } as const;

/** A calculation over an attribute's values: `sum`, `average`, `minimum` or `maximum` (#344). */
export type Calculation = keyof typeof AGGREGATES;

/**
 * A calculation over the rows `toArray()` would return, as `count()` counts them: the values of
 * the attribute or the fragment's expression are selected in a subquery, with the Relation's
 * conditions, its `distinct`, and its order, limit and offset when a limit or offset picks the
 * rows. A sum of no rows is 0.
 */
export function compileCalculation(
  writer: SqlWriter,
  query: QueryDescription,
  calculation: Calculation,
  operand: string | SafeSql,
): CompiledSql {
  const toCalculate = { ...queryToCount(query), select: undefined };
  const alias = valuesAlias(query.model);
  const inner = compileSelect(writer, toCalculate, [
    { value: operandOf(ownSource(query), operand), alias },
  ]);
  const aggregate = `${AGGREGATES[calculation]}(${quoteIdentifier(alias)})`;
  const value = calculation === "sum" ? `COALESCE(${aggregate}, 0)` : aggregate;
  return { ...inner, sql: `SELECT ${value} AS value FROM (${inner.sql}) AS calculated` };
}

/** What a Relation is grouped by (#345): its terms, in order, and the groups `having` keeps. */
export interface Grouping {
  /** Attributes, and `sql` fragments of the row. */
  readonly terms: readonly (string | SafeSql)[];
  readonly having: readonly SafeSql[];
}

/**
 * `GROUP BY` the list's first columns, by position, one for each term, then `HAVING` each of
 * `having`'s fragments.
 */
function groupByOf({ source }: Context, { terms, having }: Grouping): Raw {
  const params: unknown[] = [];
  let sql = ` GROUP BY ${terms.map((_, index) => index + 1).join(", ")}`;
  if (having.length === 0) return prewritten(sql, params);
  const kept = having.map((fragment) => `(${compileFragment(fragment, source, params)})`);
  sql += ` HAVING ${kept.join(" AND ")}`;
  return prewritten(sql, params);
}

/** An attribute's column, or a fragment's SQL. */
function operandOf(source: Source, operand: string | SafeSql): Expr {
  return operand instanceof SafeSql ? fragmentOf(operand, source) : columnOf(source, operand);
}

/** A grouped calculation: `count`, or a calculation of an attribute or a fragment. */
export interface GroupedCalculation {
  readonly operation: "count" | Calculation;
  /** What's calculated; a count without one counts rows. */
  readonly operand?: string | SafeSql;
}

/** Whether `operation` finds an extreme, which `DISTINCT` can't change. */
function isExtreme(operation: GroupedCalculation["operation"]): boolean {
  return operation === "minimum" || operation === "maximum";
}

/**
 * A calculation of each group (#345): the groups' keys, each term's value as its `keyAlias`, then
 * the result as `valuesAlias`. The Relation's order and limit pick and order the groups. After
 * `distinct()`, a count, sum or average takes each group's distinct values. A sum of only NULLs
 * is 0.
 */
export function compileGrouped(
  writer: SqlWriter,
  query: QueryDescription,
  grouping: Grouping,
  { operation, operand }: GroupedCalculation,
): CompiledSql {
  const own = ownSource(query);
  const keys = grouping.terms.map((term, index) => ({
    value: operandOf(own, term),
    alias: keyAlias(query.model, index),
  }));
  const params: unknown[] = [];
  const aggregated = operand === undefined ? "*" : writer.expr(operandOf(own, operand), { params });
  // After distinct(), each distinct value counts once; extremes don't change.
  const distinct = query.distinct && operand !== undefined && !isExtreme(operation);
  const aggregate = `${operation === "count" ? "COUNT" : AGGREGATES[operation]}(${distinct ? "DISTINCT " : ""}${aggregated})`;
  const value = operation === "sum" ? `COALESCE(${aggregate}, 0)` : aggregate;
  const projection = [
    ...keys,
    { value: prewritten(value, params), alias: valuesAlias(query.model) },
  ];
  const ungrouped = { ...query, select: undefined, distinct: false };
  return compileSelect(writer, ungrouped, projection, grouping);
}

/**
 * A name for a calculation's values that none of the Model's columns has, whatever its letter
 * case: an `ORDER BY` name matches an output column before a table's, so the order's own would
 * be lost. A column the Model doesn't declare, ordered by in a fragment's raw text, isn't seen.
 */
export function valuesAlias(model: ModelClass<Model>): string {
  return unusedName(model, "value");
}

/** A name for the key of a grouped Relation's term at `index`, unused as `valuesAlias` is. */
export function keyAlias(model: ModelClass<Model>, index: number): string {
  return unusedName(model, `key_${index}`);
}

/** `name`, with underscores before it until none of the Model's columns has it. */
function unusedName(model: ModelClass<Model>, name: string): string {
  const columns = new Set(
    [...model.attributeDefinitions.values()].map(({ column }) => column.toLowerCase()),
  );
  let alias = name;
  while (columns.has(alias)) alias = `_${alias}`;
  return alias;
}

/** Whether a limit or offset picks which rows `query` describes. */
function hasLimitOrOffset(query: QueryDescription): boolean {
  return query.limit !== undefined || query.offset !== undefined;
}

/**
 * The query a count reads: without the order unless a limit or offset picks the rows by it,
 * so SQLite doesn't sort every match only to count it (#215).
 */
function queryToCount(query: QueryDescription): QueryDescription {
  if (hasLimitOrOffset(query)) return query;
  return { ...query, order: [] };
}

/**
 * `SELECT 1 …` for whether any row `query` describes exists, within its limit and offset. The
 * order is left out: it can't change whether a row exists, even past an offset (#215).
 * `DISTINCT 1` would make the matches one row, which an offset skips, so a distinct query with
 * an offset keeps its own select list: the rows `toArray()` reads (#222).
 */
export function compileExists(writer: SqlWriter, query: QueryDescription): CompiledSql {
  const unordered = { ...query, order: [] };
  if (query.distinct && query.offset !== undefined) return compileSelect(writer, unordered);
  return compileSelect(writer, unordered, [{ value: prewritten("1", []) }]);
}

/** One ORDER BY term, a joined Model's on its join's table. */
function orderTermOf(context: Context, term: OrderTerm): Tree.OrderTerm {
  const { source, tables } = context;
  if (term instanceof JoinedOrder) {
    return orderTermOf({ ...context, source: sourceAt(tables, term.path) }, term.term);
  }
  if (term instanceof SafeSql) return fragmentOf(term, source);
  const { attribute, direction, nulls } = term;
  const value =
    term.inOrderOf === undefined
      ? columnOf(source, attribute)
      : placeInListOf(source, attribute, term.inOrderOf);
  return { kind: "ordered", value, direction, ...(nulls !== undefined && { nulls }) };
}

/**
 * `column`'s place among `values` (#350), bound as one list: each converted and normalized as a
 * condition's value is (#354), and those that can't be left out, as a list condition leaves them out.
 */
function placeInListOf(source: Source, name: string, values: readonly unknown[]): Expr {
  // Qualified, so a column the list's own rows have (json_each's `id`) still names the table's.
  const column = columnOf({ ...source, qualified: true }, name);
  const attribute = attributeFor(source.model, name);
  const cells = values
    .map((value) =>
      value === null ? null : attribute.conditionCell(attribute.normalizedCondition(value)),
    )
    .filter((cell) => cell !== noMatch);
  const list = { cells, isBinary: attribute.isBinary, filtered: attribute.isFiltered };
  return { kind: "placeInList", value: column, list };
}

/** Appends the fragment's values to `params` and returns its SQL text. */
function compileFragment(fragment: SafeSql, source: Source, params: unknown[]): string {
  let text = fragment.strings[0] ?? "";
  fragment.values.forEach((value, index) => {
    text += compileFragmentValue(value, source, params);
    text += fragment.strings[index + 1] ?? "";
  });
  return text;
}

/** One of a fragment's values: a column, or an incoming value, as SQL, or a value bound. */
function compileFragmentValue(value: unknown, source: Source, params: unknown[]): string {
  if (value instanceof ColumnReference) return columnIn(source, value.attribute);
  if (value instanceof IncomingReference) return incomingColumn(source, value.attribute);
  if (value instanceof ColumnValue) {
    // Normalized as an assigned value is (#354).
    const attribute = attributeFor(source.model, value.attribute);
    attribute.bindCells(params, attribute.storeNormalized(value.assigned));
  } else {
    params.push(writeUntypedValue(value));
  }
  return valueMark;
}

/** `excluded."column"`: the row an upsert writes, which only its `onDuplicate` reads (#531). */
function incomingColumn(source: Source, attribute: string): string {
  if (source.allowsIncoming !== true) throw incomingRefusal(attribute);
  return `excluded.${quoteIdentifier(attributeFor(source.model, attribute).column)}`;
}
