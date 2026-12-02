// An update's and a delete's SQL, written from their trees: what an update sets (a counter's new value among them), the rows they write (those their conditions keep, or those a select picks) and what an update returns.
import type { Out, SqlWriter } from "./sql-writer.ts";
import type { Counter, Delete, RemovedCount, Target, Update } from "./tree.ts";

/** `update` as SQL, the values it binds added to `out` in their placeholders' order. */
export function writeUpdate(writer: SqlWriter, update: Update, out: Out): string {
  const table = writer.quote(update.table);
  const sets = writeSets(writer, update, out);
  const target = writeTarget(writer, update.target, out);
  return `UPDATE ${table} SET ${sets}${target}${writer.returning(update.returning)}`;
}

/** `delete` as SQL, the values it binds added to `out` in their placeholders' order. */
export function writeDelete(writer: SqlWriter, { table, target }: Delete, out: Out): string {
  return `DELETE FROM ${writer.quote(table)}${writeTarget(writer, target, out)}`;
}

/**
 * A counter's value, which only a write sets: its new value, a NULL counting as 0, or how many
 * rows a counted removal removed, which its counters are taken down by.
 */
export function writeCounterValue(
  writer: SqlWriter,
  value: Counter | RemovedCount,
  out: Out,
): string {
  if (value.kind === "removedCount") return writer.removedCount();
  const { column, change, by } = value;
  return `COALESCE(${writer.quote(column)}, 0) ${change} ${writer.expr(by, out)}`;
}

/** `"c" = …, …` for each column set, or an `sql` fragment's own text. */
function writeSets(writer: SqlWriter, { sets }: Update, out: Out): string {
  if ("kind" in sets) return writer.expr(sets, out);
  return sets
    .map((set) => `${writer.quote(set.column)} = ${writer.expr(set.value, out)}`)
    .join(", ");
}

/** ` WHERE` the target's conditions, joined by `AND`, or the rows a select picks; with none, nothing. */
function writeTarget(writer: SqlWriter, target: Target, out: Out): string {
  if (target.kind === "picked") return ` WHERE ${writer.picked(target, out)}`;
  if (target.conditions.length === 0) return "";
  const conditions = target.conditions.map((condition) => writer.predicate(condition, out));
  return ` WHERE ${conditions.join(" AND ")}`;
}
