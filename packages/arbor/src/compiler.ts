// Turns a QueryDescription, or a record's key, into a select's, an update's or a delete's SQL tree, which its database's writer writes; and what a compiled statement is: SQL, or a tree its database's writer writes (ADR-0026).
import { type Attribute, attributeFor, noMatch } from "./attribute.ts";
import { isIgnoringColumns } from "./table-names.ts";
import { refuseRandomDistinct, selectedOf } from "./encryption-refusals.ts";
import type { Model, ModelClass } from "./model.ts";
import { keyNames, keyValues } from "./primary-key.ts";
import {
  amongRowsOf,
  attributeConditionOf,
  type Compared,
  columnHolds,
  conditionParam,
  rowComparisonOf,
  storedParam,
  valueListOf,
} from "./condition-values.ts";
import {
  Either,
  AmongRows,
  LinkedTo,
  isJoining,
  JoinedOrder,
  Negated,
  Conjunction,
  JoinedConditions,
  type Condition,
  type OrderTerm,
  type QueryDescription,
  RowComparison,
} from "./query.ts";
import {
  ColumnReference,
  ColumnValue,
  IncomingReference,
  incomingRefusal,
  SafeSql,
} from "./sql.ts";
import { writeUntypedValue } from "./conversion.ts";
import { schemaDatetimeStorage } from "./schema-datetime-storage.ts";
import { CounterSets } from "./counters.ts";
import { isMixedType } from "./linked-keys.ts";
import { boundValue } from "./filtering.ts";
import type { SqlWriter, Written } from "./sql/sql-writer.ts";
import type * as Tree from "./sql/tree.ts";
import {
  type Expr,
  type Join,
  type LinkedKey,
  param,
  type Predicate,
  type Raw,
  type Aggregate,
  type Aggregation,
  type GroupBy,
  type Select,
  type SelectItem,
  type SqlTree,
  type StoredColumn,
  rowOf,
} from "./sql/tree.ts";
import {
  columnOf,
  ownSource,
  sourceAt,
  unqualifiedSource,
  tablesOf,
  type Source,
  type Tables,
} from "./query-tables.ts";

/** One SQL statement ready to send, with the Model whose table it reads or writes. */
export interface CompiledSql extends Written {
  model: ModelClass<Model>;
}

/**
 * A statement compiled as a tree, which its database's writer writes when the statement is sent:
 * a record's insert is compiled before its database is known (ADR-0026).
 */
export interface CompiledTree<Tree extends SqlTree = SqlTree> {
  tree: Tree;
  model: ModelClass<Model>;
}

/**
 * A record's update or delete, which finds its row by conditions: its key's, and maybe its
 * lock's. It has at least one, so it never writes every row.
 */
export type KeyedWrite = CompiledTree<(Tree.Update | Tree.Delete) & { target: KeyedTarget }>;

/** The conditions that find a record's row: one at least. */
interface KeyedTarget extends Tree.Matching {
  readonly conditions: readonly [Predicate, ...Predicate[]];
}

/**
 * A compiled statement: its SQL, or its tree for the database's writer to write.
 * @unnamed
 */
export type Compiled = CompiledSql | CompiledTree;

/** Whether `compiled` is SQL already, rather than a tree for its database's writer. */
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
function selectOf(
  query: QueryDescription,
  projection: Projection = { attributes: query.select },
  grouping?: Grouping,
): Select {
  const tables = tablesOf(query);
  const context: Context = { tables, source: tables.own };
  if ("attributes" in projection) refuseIndistinct(query, projection.attributes);
  return {
    kind: "select",
    distinct: query.distinct === true,
    columns: "attributes" in projection ? columnsOf(tables.own, projection.attributes) : projection,
    from: tables.own.name,
    joins: joinsOf(context),
    where: query.conditions.length > 0 ? [allOf(context, query.conditions)] : [],
    ...(grouping !== undefined && { groupBy: groupByOf(context, grouping) }),
    order: query.order.map((term) => orderTermOf(context, term)),
    ...(query.limit !== undefined && { limit: param(query.limit) }),
    ...(query.offset !== undefined && { offset: param(query.offset) }),
  };
}

/** Refuses `distinct()` over the values of `names`, when one is encrypted differently each time (#651). */
function refuseIndistinct(query: QueryDescription, names: readonly string[] = []): void {
  refuseRandomDistinct(
    query,
    names.map((name) => selectedOf(query.model, name)),
  );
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
  return { linked: linked.column, key: linkedKeyOf(key, linked.attribute) };
}

/**
 * `key`'s column selected as its database compares it with `linked`'s, a key of the same kind
 * (text, a number, a uuid, or another type alike), though a number may be of another type or
 * width (#625).
 */
export function linkedKeyOf(key: LinkSide, linked: Attribute): LinkedKey {
  return {
    kind: "linkedKey",
    key: key.column,
    keyColumn: storedColumn(key.attribute),
    linked: storedColumn(linked),
  };
}

/** An attribute's column as its table holds it. */
const storedColumn = ({ table, column, storedType }: Attribute): StoredColumn => ({
  table,
  column,
  storedType,
});

/** A link's side as text: a text attribute's column as it is, any other's cast. */
export const textOf = ({ column, attribute }: LinkSide): Expr =>
  attribute.storedType === "string" ? column : { kind: "asText", value: column };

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
  if (condition instanceof Conjunction) return allOf(context, condition.conditions);
  if (condition instanceof SafeSql) return fragmentOf(condition, source);
  if (condition instanceof LinkedTo) return linkedToOf(context, condition);
  if (condition instanceof AmongRows) {
    return amongRowsOf(comparedOf(source, condition.attributes), condition.rows);
  }
  if (condition instanceof RowComparison) {
    return rowComparisonOf(comparedOf(source, condition.attributes), condition);
  }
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
    return attributeConditionOf(compared, value);
  });
  return { kind: "and", terms };
}

/** Each of `names`' columns in `source`, and its attribute. */
function comparedOf(source: Source, names: readonly string[]): Compared[] {
  return names.map((name) => ({
    column: columnOf(source, name),
    attribute: attributeFor(source.model, name),
  }));
}

/**
 * `attr IN (SELECT key FROM … WHERE …)`: the keys of the records `owners` finds, several compared
 * together, `(a, b) IN (SELECT …)` (#650). With a limit or offset, its order picks those records;
 * without, it's left out, as it can't change them. Each key is selected so it compares with its
 * attribute as a condition would, across key types.
 */
function linkedToOf({ source }: Context, { attributes, owners, ownerKeys }: LinkedTo): Predicate {
  const ownersSource = ownSource(owners);
  const sides = attributes.map((attribute, index) =>
    linkSides(
      { column: columnOf(source, attribute), attribute: attributeFor(source.model, attribute) },
      {
        column: columnOf(ownersSource, ownerKeys[index]!),
        attribute: attributeFor(owners.model, ownerKeys[index]!),
      },
    ),
  );
  const limited = owners.limit !== undefined || owners.offset !== undefined;
  const order = limited ? owners.order : [];
  // A distinct() with includes selects every column (a distinct select() can't be preloaded),
  // so the primary key already makes each row distinct: left out, it changes nothing.
  const select = selectOf(
    { ...owners, order, distinct: false },
    sides.map(({ key }) => ({ value: key })),
  );
  const subquery: Tree.Limited | Select = limited ? { kind: "limited", select } : select;
  return { kind: "in", value: rowOf(sides.map(({ linked }) => linked)), subquery };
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
    // Normalized as an assigned value is (#354), and compared as the attribute's values are.
    const attribute = attributeFor(source.model, value.attribute);
    return conditionParam(attribute, attribute.storeNormalized(value.assigned));
  }
  return param(writeUntypedValue(value, schemaDatetimeStorage(source.model)));
}

/** An attribute and the value to write to it. */
export type Assignment = readonly [attribute: string, value: unknown];

/** What an update sets: attributes' values, an `sql` fragment's sets, or a counter write's. */
export type Changes = readonly Assignment[] | SafeSql | CounterSets;

/**
 * `UPDATE … SET … WHERE <primary key> = ?` for the given attribute values, or an `sql`
 * fragment's sets, `RETURNING` the `returning` attributes. `storedKey` is the key as stored in
 * D1 (the row's key before any change to it), so it's bound as-is.
 */
export function compileUpdate(
  model: ModelClass<Model>,
  changes: Changes,
  storedKey: unknown,
  returning: readonly string[] = [],
): KeyedWrite {
  return updateByKey(model, setsOf(model, changes), storedKey, returning);
}

/** `compileUpdate` of sets built already: what each column is set to, as the tree's nodes. */
export function updateByKey(
  model: ModelClass<Model>,
  sets: Tree.Update["sets"],
  storedKey: unknown,
  returning: readonly string[] = [],
): KeyedWrite {
  const columns = returning.map((name) => attributeFor(model, name).column);
  const tree: KeyedWrite["tree"] = {
    kind: "update",
    table: model.table,
    sets,
    target: byKey(model, storedKey),
    ...(columns.length > 0 && { returning: { kind: "columns", columns } }),
  };
  return { tree, model };
}

/**
 * Each attribute's column set to its value, stored and bound, or an `sql` fragment's sets, or a
 * counter write's, built already.
 */
function setsOf(model: ModelClass<Model>, changes: Changes): Tree.Update["sets"] {
  if (changes instanceof SafeSql) return fragmentOf(changes, unqualifiedSource(model));
  if (changes instanceof CounterSets) return changes.sets;
  return changes.map(([name, value]) => {
    const attribute = attributeFor(model, name);
    return { column: attribute.column, value: storedParam(attribute, value) };
  });
}

/**
 * The row whose primary key is `storedKey`, the key as stored, bound as-is: a composite key's
 * every attribute (#650).
 */
function byKey(model: ModelClass<Model>, storedKey: unknown): KeyedTarget {
  const conditions = keyHolds(model, storedKey);
  return { kind: "matching", conditions: conditions as [Predicate, ...Predicate[]] };
}

/** Each of the primary key's columns holding its part of `storedKey`, the key as stored. */
export function keyHolds(model: ModelClass<Model>, storedKey: unknown): readonly Predicate[] {
  const cells = keyValues(model, storedKey);
  return keyNames(model).map((name, index) => columnHolds(attributeFor(model, name), cells[index]));
}

/**
 * The rows `query` describes, for an update or a delete: those its conditions keep; with a limit
 * or offset, or joins (#24), those whose primary key is among the ones a select of it picks, in
 * its order; none for `none()`. Order without a limit, select and includes don't matter to a
 * write.
 */
function targetOf(query: QueryDescription): Tree.Target {
  if (query.none) return { kind: "matching", conditions: [{ kind: "nothing" }] };
  if (!hasLimitOrOffset(query) && !isJoining(query)) {
    if (query.conditions.length === 0) return { kind: "matching", conditions: [] };
    const tables = tablesOf(query);
    return {
      kind: "matching",
      conditions: [allOf({ tables, source: tables.own }, query.conditions)],
    };
  }
  const names = keyNames(query.model);
  const own = ownSource(query);
  const select = selectOf(
    { ...query, distinct: false },
    names.map((name) => ({ value: columnOf(own, name) })),
  );
  const keys = names.map((name) => attributeFor(query.model, name).column);
  return { kind: "picked", keys, select };
}

/** `UPDATE … SET … WHERE …` for every row `query` describes. */
export function compileUpdateAll(
  query: QueryDescription,
  changes: Changes,
): CompiledTree<Tree.Update> {
  const { model } = query;
  const tree: Tree.Update = {
    kind: "update",
    table: model.table,
    sets: setsOf(model, changes),
    target: targetOf(query),
  };
  return { tree, model };
}

/** `DELETE … WHERE …` for every row `query` describes. */
export function compileDeleteAll(query: QueryDescription): CompiledTree<Tree.Delete> {
  const { model } = query;
  return { tree: { kind: "delete", table: model.table, target: targetOf(query) }, model };
}

/** `DELETE … WHERE <primary key> = ?`, with the key as stored in D1. */
export function compileDelete(model: ModelClass<Model>, storedKey: unknown): KeyedWrite {
  return { tree: { kind: "delete", table: model.table, target: byKey(model, storedKey) }, model };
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
  return compileAggregation(writer, query.model, countOf(query, attribute));
}

/** `compileCount`'s tree: the count of `query`'s rows, or of `attribute`'s values in them. */
export function countOf(query: QueryDescription, attribute?: string): Aggregation {
  const toCount = queryToCount(query);
  const counted = (of: Select, aggregate: Aggregate): Aggregation => ({
    kind: "aggregation",
    aggregate,
    of,
  });
  if (attribute === undefined) return counted(selectOf(toCount), aggregateOf("count"));
  const column = columnOf(unqualifiedSource(query.model), attribute);
  refuseIndistinct(query, [attribute]);
  if (query.distinct && hasLimitOrOffset(query)) {
    // The limit and offset pick from the distinct values, the ones
    // `pluck(attr)` returns, and the non-null ones are counted (#250). A `DISTINCT` on the
    // outer `COUNT` would count what's left of every row.
    return counted(selectOf(toCount, { attributes: [attribute] }), aggregateOf("count", column));
  }
  const inner = selectOf({ ...toCount, select: undefined, distinct: false });
  return counted(inner, aggregateOf("count", column, query.distinct === true));
}

/**
 * `operation` (a count, sum, average, minimum or maximum) of `operand`'s values, distinct ones
 * when `distinct` is set; a count without an operand counts rows.
 */
const aggregateOf = (
  operation: Aggregate["function"],
  operand?: Expr,
  distinct = false,
): Aggregate => ({
  kind: "aggregate",
  function: operation,
  distinct,
  ...(operand !== undefined && { operand }),
});

/** `aggregation` written as SQL, for `model`. */
function compileAggregation(
  writer: SqlWriter,
  model: ModelClass<Model>,
  aggregation: Aggregation,
): CompiledSql {
  return { ...writer.write(aggregation), model };
}

/** A calculation over an attribute's values: `sum`, `average`, `minimum` or `maximum` (#344). */
export type Calculation = Exclude<Aggregate["function"], "count">;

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
  const of = selectOf(toCalculate, [{ value: operandOf(ownSource(query), operand), alias }]);
  const aggregate = aggregateOf(calculation, { kind: "column", column: alias });
  return compileAggregation(writer, query.model, { kind: "aggregation", aggregate, of });
}

/** What a Relation is grouped by (#345): its terms, in order, and the groups `having` keeps. */
export interface Grouping {
  /** Attributes, and `sql` fragments of the row. */
  readonly terms: readonly (string | SafeSql)[];
  readonly having: readonly SafeSql[];
}

/** Grouped by the list's first columns, one for each term, keeping the groups `having` keeps. */
function groupByOf({ source }: Context, { terms, having }: Grouping): GroupBy {
  return { keyCount: terms.length, having: having.map((fragment) => fragmentOf(fragment, source)) };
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
  // After distinct(), each distinct value counts once; extremes don't change.
  const distinct = query.distinct === true && operand !== undefined && !isExtreme(operation);
  const aggregated = operand === undefined ? undefined : operandOf(own, operand);
  if (distinct && typeof operand === "string") refuseIndistinct(query, [operand]);
  const value = aggregateOf(operation, aggregated, distinct);
  const projection = [...keys, { value, alias: valuesAlias(query.model) }];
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
  return compileSelect(writer, unordered, [{ value: { kind: "literal", value: 1 } }]);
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
  return { kind: "placeInList", value: column, list: valueListOf(attribute, cells) };
}
