// A select's SQL, written from its tree: what it lists, its tables and joins, its conditions, its order and its pagination.
import type { Out, SqlWriter } from "./sql-writer.ts";
import type { Join, OrderTerm, Predicate, Select, SelectItem } from "./tree.ts";

/** `select` as SQL, the values it binds added to `out` in their placeholders' order. */
export function writeSelect(writer: SqlWriter, select: Select, out: Out): string {
  const columns = select.columns.map((item) => writeItem(writer, item, out)).join(", ");
  let sql = `SELECT ${select.distinct ? "DISTINCT " : ""}${columns}`;
  sql += ` FROM ${writer.quote(select.from)}`;
  sql += select.joins.map((join) => writeJoin(writer, join, out)).join("");
  if (select.where !== undefined) sql += ` WHERE ${writer.predicate(select.where, out)}`;
  if (select.grouping !== undefined) sql += writer.expr(select.grouping, out);
  if (select.order.length > 0) {
    sql += ` ORDER BY ${select.order.map((term) => writeOrderTerm(writer, term, out)).join(", ")}`;
  }
  return sql + writer.pagination(select, out);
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
  if (term.kind === "raw") return writer.expr(term, out);
  const nulls = term.nulls === undefined ? "" : ` NULLS ${term.nulls.toUpperCase()}`;
  return `${writer.expr(term.value, out)} ${term.direction.toUpperCase()}${nulls}`;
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
  between: (writer, { value, low, high }, out) =>
    `${writer.expr(value, out)} BETWEEN ${writer.expr(low, out)} AND ${writer.expr(high, out)}`,
  isNull: (writer, { value }, out) => `${writer.expr(value, out)} IS NULL`,
  nothing: () => "1 = 0",
  inList: (writer, inList, out) => writer.inList(inList, out),
  in: (writer, { value, subquery }, out) =>
    `(${writer.expr(value, out)} IN (${writer.subquery(subquery, out)}))`,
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
