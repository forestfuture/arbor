// A select's SQL, written from its tree: what it lists, its tables and joins, its conditions, its order and its pagination.
import type { Out, SqlWriter } from "./sql-writer.ts";
import type {
  Aggregate,
  Aggregation,
  AsText,
  ExactText,
  GroupBy,
  Join,
  LinkedKey,
  Literal,
  OrderTerm,
  PlaceInList,
  Predicate,
  Row,
  Select,
  SelectItem,
  Subquery,
} from "./tree.ts";

/** `select` as SQL, the values it binds added to `out` in their placeholders' order. */
export function writeSelect(writer: SqlWriter, select: Select, out: Out): string {
  const columns = select.columns.map((item) => writeItem(writer, item, out)).join(", ");
  let sql = `SELECT ${select.distinct ? "DISTINCT " : ""}${columns}`;
  if (select.from !== undefined) sql += ` FROM ${writer.quote(select.from)}`;
  sql += select.joins.map((join) => writeJoin(writer, join, out)).join("");
  if (select.where.length > 0) {
    sql += ` WHERE ${select.where.map((predicate) => writer.predicate(predicate, out)).join(" AND ")}`;
  }
  sql += writeGroupBy(writer, select.groupBy, out);
  if (select.order.length > 0) {
    sql += ` ORDER BY ${select.order.map((term) => writeOrderTerm(writer, term, out)).join(", ")}`;
  }
  return sql + writer.pagination(select, out);
}

/** One value of a select's rows: a count as `count`, any other calculation as `value`. */
export function writeAggregation(
  writer: SqlWriter,
  { aggregate, of }: Aggregation,
  out: Out,
): string {
  const [name, rows] =
    aggregate.function === "count" ? ["count", "counted"] : ["value", "calculated"];
  const value = writer.expr(aggregate, out);
  return `SELECT ${value} AS ${name} FROM (${writeSelect(writer, of, out)}) AS ${rows}`;
}

/** ` GROUP BY` the first listed values, by position, and ` HAVING` the groups' conditions. */
function writeGroupBy(writer: SqlWriter, groupBy: GroupBy | undefined, out: Out): string {
  if (groupBy === undefined) return "";
  const positions = Array.from({ length: groupBy.keyCount }, (_, index) => index + 1);
  const kept = groupBy.having.map((predicate) => writer.predicate(predicate, out));
  const having = kept.length === 0 ? "" : ` HAVING ${kept.join(" AND ")}`;
  return ` GROUP BY ${positions.join(", ")}${having}`;
}

/** Each aggregate's SQL function. */
const AGGREGATES = { count: "COUNT", sum: "SUM", average: "AVG", minimum: "MIN", maximum: "MAX" };

/**
 * A value a read has: several in a row, a cast, a link's key, a place in a list, an aggregate, a number or NULL, or
 * a subquery's value.
 */
export function writeReadValue(
  writer: SqlWriter,
  value: Row | AsText | ExactText | LinkedKey | PlaceInList | Aggregate | Literal | Subquery,
  out: Out,
): string {
  switch (value.kind) {
    case "row":
      return `(${value.values.map((each) => writer.expr(each, out)).join(", ")})`;
    case "asText":
      return writer.asText(value, out);
    case "exactText":
      return writer.exactText(value, out);
    case "linkedKey":
      return writer.linkedKey(value, out);
    case "placeInList":
      return writer.placeInList(value, out);
    case "aggregate":
      return writeAggregate(writer, value, out);
    case "literal":
      return value.value === null ? "NULL" : String(value.value);
    case "subquery":
      return `(${writeSubquery(writer, value.select, out)})`;
  }
}

/** A subquery's select, or its aggregation. */
function writeSubquery(writer: SqlWriter, select: Select | Aggregation, out: Out): string {
  return select.kind === "select"
    ? writeSelect(writer, select, out)
    : writeAggregation(writer, select, out);
}

/** An aggregate: a sum of no values is 0, not NULL. */
function writeAggregate(writer: SqlWriter, aggregate: Aggregate, out: Out): string {
  const operand = aggregate.operand === undefined ? "*" : writer.expr(aggregate.operand, out);
  const written = `${AGGREGATES[aggregate.function]}(${aggregate.distinct ? "DISTINCT " : ""}${operand})`;
  return aggregate.function === "sum" ? `COALESCE(${written}, 0)` : written;
}

/** A listed value, `AS` its alias if it has one. */
function writeItem(writer: SqlWriter, { value, alias }: SelectItem, out: Out): string {
  const written = writer.expr(value, out);
  return alias === undefined ? written : `${written} AS ${writer.quote(alias)}`;
}

/** ` INNER JOIN` or ` LEFT OUTER JOIN` a table, by its alias if it has one, `ON` its conditions. */
function writeJoin(writer: SqlWriter, join: Join, out: Out): string {
  const kind = join.kind === "inner" ? "INNER JOIN" : "LEFT OUTER JOIN";
  const alias = join.alias === undefined ? "" : ` ${writer.quote(join.alias)}`;
  const on = join.on.map((predicate) => writer.predicate(predicate, out)).join(" AND ");
  return ` ${kind} ${writer.quote(join.table)}${alias} ON ${on}`;
}

/** An order's term: a fragment as it's written, or a value and its direction. */
function writeOrderTerm(writer: SqlWriter, term: OrderTerm, out: Out): string {
  return term.kind === "raw" ? writer.expr(term, out) : writer.ordered(term, out);
}

/** How each kind of condition is written. */
type PredicateWriters = {
  readonly [Kind in Predicate["kind"]]: (
    writer: SqlWriter,
    predicate: Extract<Predicate, { kind: Kind }>,
    out: Out,
  ) => string;
};

/** `terms`, each a condition, joined by `operator` in parentheses. */
const joined = (writer: SqlWriter, terms: readonly Predicate[], operator: string, out: Out) =>
  `(${terms.map((term) => writer.predicate(term, out)).join(` ${operator} `)})`;

const predicateWriters: PredicateWriters = {
  and: (writer, { terms }, out) =>
    terms.length === 0 ? "(1 = 1)" : joined(writer, terms, "AND", out),
  or: (writer, { terms }, out) => joined(writer, terms, "OR", out),
  not: (writer, { term }, out) => `(NOT ${writer.predicate(term, out)})`,
  compare: (writer, { operator, left, right }, out) =>
    `${writer.expr(left, out)} ${operator} ${writer.expr(right, out)}`,
  compareRows: (writer, comparison, out) => writer.compareRows(comparison, out),
  between: (writer, { value, low, high }, out) =>
    `${writer.expr(value, out)} BETWEEN ${writer.expr(low, out)} AND ${writer.expr(high, out)}`,
  isNull: (writer, { value }, out) => `${writer.expr(value, out)} IS NULL`,
  nothing: () => "1 = 0",
  inList: (writer, inList, out) => writer.inList(inList, out),
  inRows: (writer, inRows, out) => writer.inRows(inRows, out),
  in: (writer, { value, subquery }, out) =>
    `(${writer.expr(value, out)} IN (${writer.subquery(subquery, out)}))`,
  exists: (writer, { select }, out) => `EXISTS (${writeSelect(writer, select, out)})`,
  textPattern: (writer, pattern, out) => writer.textPattern(pattern, out),
  raw: (writer, fragment, out) => `(${writer.expr(fragment, out)})`,
};

/** A condition as SQL. */
export function writePredicate(writer: SqlWriter, predicate: Predicate, out: Out): string {
  const write = predicateWriters[predicate.kind] as (
    writer: SqlWriter,
    predicate: Predicate,
    out: Out,
  ) => string;
  return write(writer, predicate, out);
}
